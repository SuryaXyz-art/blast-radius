#![no_std]
//! Example vault: holds one token for many people and can be upgraded.
//!
//! Built three times from this one file:
//! - default: the live version
//! - `v2-good`: adds `free_to_move`, everything else stays
//! - `v2-bad`: renames the key that balances are saved under. The code compiles and looks tidy,
//!   but after the upgrade everybody's old balance reads as zero.

use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, ContractExecutable, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotEnoughBalance = 1,
    AmountMustBePositive = 2,
    NotTheOperator = 3,
}

#[contracttype]
pub enum Key {
    Admin,
    Token,
    Total,
}

/// The name that each balance is saved under.
#[cfg(not(feature = "v2-bad"))]
#[contracttype]
pub enum Slot {
    Balance(Address),
}

#[cfg(feature = "v2-bad")]
#[contracttype]
pub enum Slot {
    Funds(Address),
}

#[contractevent]
pub struct Deposit {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdraw {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

const DAY: u32 = 17_280;
const KEEP: u32 = 60 * DAY;

#[cfg(not(feature = "v2-bad"))]
fn slot(user: &Address) -> Slot {
    Slot::Balance(user.clone())
}

#[cfg(feature = "v2-bad")]
fn slot(user: &Address) -> Slot {
    Slot::Funds(user.clone())
}

fn read(env: &Env, user: &Address) -> i128 {
    env.storage().persistent().get(&slot(user)).unwrap_or(0)
}

fn write(env: &Env, user: &Address, amount: i128) {
    let key = slot(user);
    env.storage().persistent().set(&key, &amount);
    env.storage().persistent().extend_ttl(&key, KEEP / 2, KEEP);
    env.storage().instance().extend_ttl(KEEP / 2, KEEP);
}

fn take(env: &Env, user: &Address, amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::AmountMustBePositive);
    }
    let left = read(env, user) - amount;
    if left < 0 {
        return Err(Error::NotEnoughBalance);
    }
    write(env, user, left);
    Ok(())
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Token, &token);
        env.storage().instance().set(&Key::Total, &0i128);
    }

    pub fn deposit(env: Env, user: Address, amount: i128) -> Result<i128, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::AmountMustBePositive);
        }
        token::Client::new(&env, &Self::token(env.clone())).transfer(&user, &env.current_contract_address(), &amount);
        let balance = read(&env, &user) + amount;
        write(&env, &user, balance);
        env.storage().instance().set(&Key::Total, &(Self::total(env.clone()) + amount));
        Deposit { user, amount }.publish(&env);
        Ok(balance)
    }

    pub fn withdraw(env: Env, user: Address, amount: i128) -> Result<i128, Error> {
        user.require_auth();
        take(&env, &user, amount)?;
        env.storage().instance().set(&Key::Total, &(Self::total(env.clone()) - amount));
        token::Client::new(&env, &Self::token(env.clone())).transfer(&env.current_contract_address(), &user, &amount);
        Withdraw { user: user.clone(), amount }.publish(&env);
        Ok(read(&env, &user))
    }

    /// Moves money between two people inside the vault. Other apps use this to get paid.
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        take(&env, &from, amount)?;
        write(&env, &to, read(&env, &to) + amount);
        Transfer { from, to, amount }.publish(&env);
        Ok(())
    }

    pub fn balance(env: Env, user: Address) -> i128 {
        read(&env, &user)
    }

    pub fn total(env: Env) -> i128 {
        env.storage().instance().get(&Key::Total).unwrap_or(0)
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    /// Same shape as OpenZeppelin's `Upgradeable`: the operator must be the admin.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>, operator: Address) -> Result<(), Error> {
        operator.require_auth();
        if operator != Self::admin(env.clone()) {
            return Err(Error::NotTheOperator);
        }
        env.deployer().update_current_contract(ContractExecutable::Wasm(new_wasm_hash));
        Ok(())
    }
}

#[cfg(feature = "v2-good")]
#[contractimpl]
impl Vault {
    /// New in v2-good: how much a person can move after keeping `reserve`.
    pub fn free_to_move(env: Env, user: Address, reserve: i128) -> i128 {
        (read(&env, &user) - reserve).max(0)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    fn setup() -> (Env, VaultClient<'static>, token::Client<'static>, Address) {
        let env = Env::default();
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let token = env.register_stellar_asset_contract_v2(issuer).address();
        let admin = Address::generate(&env);
        let vault = VaultClient::new(&env, &env.register(Vault, (&admin, &token)));
        let user = Address::generate(&env);
        token::StellarAssetClient::new(&env, &token).mint(&user, &1_000);
        let token = token::Client::new(&env, &token);
        (env, vault, token, user)
    }

    #[test]
    fn money_in_and_out_adds_up() {
        let (env, vault, token, user) = setup();
        let shop = Address::generate(&env);
        assert_eq!(vault.deposit(&user, &600), 600);
        vault.transfer(&user, &shop, &200);
        assert_eq!(vault.withdraw(&user, &100), 300);
        assert_eq!((vault.balance(&shop), vault.total()), (200, 500));
        assert_eq!((token.balance(&user), token.balance(&vault.address)), (500, 500));
    }

    #[test]
    fn refuses_bad_amounts() {
        let (_, vault, _, user) = setup();
        vault.deposit(&user, &10);
        assert_eq!(vault.try_withdraw(&user, &11), Err(Ok(Error::NotEnoughBalance)));
        assert_eq!(vault.try_withdraw(&user, &0), Err(Ok(Error::AmountMustBePositive)));
        assert_eq!(vault.try_deposit(&user, &-5), Err(Ok(Error::AmountMustBePositive)));
        assert_eq!(vault.try_transfer(&user, &user, &-5), Err(Ok(Error::AmountMustBePositive)));
    }

    #[test]
    fn paying_yourself_does_not_create_money() {
        let (_, vault, _, user) = setup();
        vault.deposit(&user, &10);
        vault.transfer(&user, &user, &4);
        assert_eq!(vault.balance(&user), 10);
    }

    #[test]
    fn only_the_admin_can_upgrade() {
        let (env, vault, _, user) = setup();
        let code = BytesN::from_array(&env, &[1; 32]);
        assert_eq!(vault.try_upgrade(&code, &user), Err(Ok(Error::NotTheOperator)));
    }
}
