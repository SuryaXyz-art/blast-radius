#![no_std]
//! Example apps that depend on somebody else's vault. Deployed three times: a shop, a club and a lender.

use soroban_sdk::{contract, contractclient, contracterror, contractevent, contractimpl, contracttype, Address, Env, String};

#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn transfer(env: Env, from: Address, to: Address, amount: i128);
    fn balance(env: Env, user: Address) -> i128;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotEnoughCollateral = 1,
}

#[contracttype]
pub enum Key {
    Name,
    Vault,
    Loan(Address),
}

#[contractevent]
pub struct Used {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contract]
pub struct App;

fn vault(env: &Env) -> VaultClient<'_> {
    VaultClient::new(env, &env.storage().instance().get::<_, Address>(&Key::Vault).unwrap())
}

#[contractimpl]
impl App {
    pub fn __constructor(env: Env, name: String, vault: Address) {
        env.storage().instance().set(&Key::Name, &name);
        env.storage().instance().set(&Key::Vault, &vault);
    }

    pub fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    /// Shop: pay from the vault. If the vault fails, the shop fails too.
    pub fn buy(env: Env, user: Address, price: i128) {
        user.require_auth();
        vault(&env).transfer(&user, &env.current_contract_address(), &price);
        Used { user, amount: price }.publish(&env);
    }

    /// Club: renew a membership. A failed payment is swallowed, and the member simply gets a grace period.
    /// The call always succeeds, so nobody notices when payments stop. Real apps do this.
    pub fn renew(env: Env, user: Address, fee: i128) {
        user.require_auth();
        let _ = vault(&env).try_transfer(&user, &env.current_contract_address(), &fee);
        Used { user, amount: fee }.publish(&env);
    }

    /// Lender: borrow up to half of the balance in the vault.
    pub fn borrow(env: Env, user: Address, amount: i128) -> Result<i128, Error> {
        user.require_auth();
        let key = Key::Loan(user.clone());
        let owed: i128 = env.storage().persistent().get(&key).unwrap_or(0) + amount;
        if amount <= 0 || owed * 2 > vault(&env).balance(&user) {
            return Err(Error::NotEnoughCollateral);
        }
        env.storage().persistent().set(&key, &owed);
        // The vault publishes no event for a read, so a one-unit fee makes this lender visible in its history.
        vault(&env).transfer(&user, &env.current_contract_address(), &1);
        Used { user, amount }.publish(&env);
        Ok(owed)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    mod bank {
        use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};
        #[contract]
        pub struct Bank;
        #[contractimpl]
        impl Bank {
            pub fn set(env: Env, balance: i128) {
                env.storage().instance().set(&symbol_short!("b"), &balance);
            }
            pub fn balance(env: Env, _user: Address) -> i128 {
                env.storage().instance().get(&symbol_short!("b")).unwrap_or(0)
            }
            pub fn transfer(env: Env, from: Address, _to: Address, amount: i128) {
                let left = Self::balance(env.clone(), from) - amount;
                assert!(left >= 0);
                Self::set(env, left);
            }
        }
    }

    fn setup(balance: i128) -> (AppClient<'static>, bank::BankClient<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let bank = bank::BankClient::new(&env, &env.register(bank::Bank, ()));
        bank.set(&balance);
        let app = AppClient::new(&env, &env.register(App, (String::from_str(&env, "Shop"), &bank.address)));
        (app, bank, Address::generate(&env))
    }

    #[test]
    fn shop_fails_loudly_and_club_fails_quietly() {
        let (app, bank, user) = setup(10);
        app.buy(&user, &4);
        app.renew(&user, &4);
        assert_eq!(bank.balance(&user), 2);
        assert!(app.try_buy(&user, &4).is_err());
        assert!(app.try_renew(&user, &4).is_ok());
        assert_eq!(bank.balance(&user), 2);
    }

    #[test]
    fn lender_asks_for_double() {
        let (app, _, user) = setup(101);
        assert_eq!(app.borrow(&user, &50), 50);
        assert_eq!(app.try_borrow(&user, &1), Err(Ok(Error::NotEnoughCollateral)));
        assert_eq!(app.try_borrow(&user, &-1), Err(Ok(Error::NotEnoughCollateral)));
    }
}
