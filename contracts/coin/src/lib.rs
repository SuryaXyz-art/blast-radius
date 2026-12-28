#![no_std]
//! Testnet only. Stands in for a Stellar asset, such as XLM or USDC, next to the copies that `twin` makes.
//!
//! The asset contract of Stellar itself can't be copied, because the network keeps the balances of accounts outside of
//! it. This one saves its data in the same shape, answers the same questions, and refuses with the same error numbers.

use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, symbol_short, Address, Env, MuxedAddress, String, Symbol};

/// The numbers come from Stellar's own asset contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NegativeAmount = 8,
    Allowance = 9,
    Balance = 10,
    Deauthorized = 11,
    Overflow = 12,
}

#[contracttype]
pub struct AllowanceDataKey {
    pub from: Address,
    pub spender: Address,
}

#[contracttype]
pub struct AllowanceValue {
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contracttype]
pub struct BalanceValue {
    pub amount: i128,
    pub authorized: bool,
    pub clawback: bool,
}

#[contracttype]
pub enum DataKey {
    Allowance(AllowanceDataKey),
    Balance(Address),
}

#[contracttype]
pub enum InstanceDataKey {
    Admin,
}

#[contracttype]
pub struct Metadata {
    pub decimal: u32,
    pub name: String,
    pub symbol: String,
}
const METADATA: Symbol = symbol_short!("METADATA");

#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

fn read(env: &Env, id: &Address) -> BalanceValue {
    env.storage().persistent().get(&DataKey::Balance(id.clone())).unwrap_or(BalanceValue { amount: 0, authorized: true, clawback: false })
}

/// Adds money, or takes it away when `by` is negative.
fn change(env: &Env, id: &Address, by: i128) -> Result<(), Error> {
    let mut balance = read(env, id);
    if !balance.authorized {
        return Err(Error::Deauthorized);
    }
    balance.amount = balance.amount.checked_add(by).ok_or(Error::Overflow)?;
    if balance.amount < 0 {
        return Err(Error::Balance);
    }
    env.storage().persistent().set(&DataKey::Balance(id.clone()), &balance);
    Ok(())
}

fn positive(amount: i128) -> Result<(), Error> {
    if amount < 0 { Err(Error::NegativeAmount) } else { Ok(()) }
}

fn allowed(env: &Env, from: Address, spender: Address) -> AllowanceValue {
    let none = AllowanceValue { amount: 0, live_until_ledger: 0 };
    let value = env.storage().temporary().get(&DataKey::Allowance(AllowanceDataKey { from, spender })).unwrap_or(none);
    if value.live_until_ledger < env.ledger().sequence() { AllowanceValue { amount: 0, ..value } } else { value }
}

fn use_allowance(env: &Env, from: &Address, spender: Address, amount: i128) -> Result<(), Error> {
    let mut value = allowed(env, from.clone(), spender.clone());
    if value.amount < amount {
        return Err(Error::Allowance);
    }
    value.amount -= amount;
    env.storage().temporary().set(&DataKey::Allowance(AllowanceDataKey { from: from.clone(), spender }), &value);
    Ok(())
}

fn metadata(env: &Env) -> Metadata {
    env.storage().instance().get(&METADATA).unwrap()
}

fn administrator(env: &Env) -> Address {
    env.storage().instance().get(&InstanceDataKey::Admin).unwrap()
}

#[contract]
pub struct Coin;

#[contractimpl]
impl Coin {
    pub fn balance(env: Env, id: Address) -> i128 {
        read(&env, &id).amount
    }

    pub fn authorized(env: Env, id: Address) -> bool {
        read(&env, &id).authorized
    }

    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        allowed(&env, from, spender).amount
    }

    pub fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) -> Result<(), Error> {
        positive(amount)?;
        from.require_auth();
        let key = DataKey::Allowance(AllowanceDataKey { from, spender });
        env.storage().temporary().set(&key, &AllowanceValue { amount, live_until_ledger });
        let left = live_until_ledger.saturating_sub(env.ledger().sequence());
        if amount > 0 && left > 0 {
            env.storage().temporary().extend_ttl(&key, left, left);
        }
        Ok(())
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) -> Result<(), Error> {
        positive(amount)?;
        from.require_auth();
        Self::pass(&env, from, to.address(), amount)
    }

    pub fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        positive(amount)?;
        spender.require_auth();
        use_allowance(&env, &from, spender, amount)?;
        Self::pass(&env, from, to, amount)
    }

    pub fn burn(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        positive(amount)?;
        from.require_auth();
        change(&env, &from, -amount)?;
        Burn { from, amount }.publish(&env);
        Ok(())
    }

    pub fn burn_from(env: Env, spender: Address, from: Address, amount: i128) -> Result<(), Error> {
        positive(amount)?;
        spender.require_auth();
        use_allowance(&env, &from, spender, amount)?;
        change(&env, &from, -amount)?;
        Burn { from, amount }.publish(&env);
        Ok(())
    }

    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        positive(amount)?;
        administrator(&env).require_auth();
        change(&env, &to, amount)?;
        Mint { to, amount }.publish(&env);
        Ok(())
    }

    pub fn admin(env: Env) -> Address {
        administrator(&env)
    }

    pub fn decimals(env: Env) -> u32 {
        metadata(&env).decimal
    }

    pub fn name(env: Env) -> String {
        metadata(&env).name
    }

    pub fn symbol(env: Env) -> String {
        metadata(&env).symbol
    }
}

impl Coin {
    fn pass(env: &Env, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        change(env, &from, -amount)?;
        change(env, &to, amount)?;
        Transfer { from, to, amount }.publish(env);
        Ok(())
    }
}

#[cfg(test)]
mod test;
