#![no_std]
//! Testnet only. Builds a complete example in one transaction: an approval lock, a vault behind it and three apps
//! that use the vault. Everybody who tries Blast Radius gets their own.

use soroban_sdk::{contract, contractimpl, contracttype, vec, Address, Bytes, BytesN, Env, IntoVal, String, Val, Vec};

#[contracttype]
#[derive(Clone)]
pub struct Codes {
    pub gate: BytesN<32>,
    pub vault: BytesN<32>,
    pub app: BytesN<32>,
    /// The token that the vaults hold.
    pub token: Address,
}

/// Same fields as the gate's `Config`.
#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub admin: Address,
    pub board: BytesN<32>,
    pub witness_a: Address,
    pub witness_b: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Town {
    pub gate: Address,
    pub vault: Address,
    pub shop: Address,
    pub club: Address,
    pub lender: Address,
}

#[contracttype]
enum Key {
    Codes,
}

#[contract]
pub struct Practice;

#[contractimpl]
impl Practice {
    pub fn __constructor(env: Env, codes: Codes) {
        env.storage().instance().set(&Key::Codes, &codes);
    }

    /// `salt` is any new random value. The addresses also depend on the admin, so nobody can take yours first.
    pub fn create(env: Env, config: Config, salt: BytesN<32>) -> Town {
        config.admin.require_auth();
        let codes: Codes = env.storage().instance().get(&Key::Codes).unwrap();
        let admin = config.admin.clone();
        let deploy = |part: u8, code: &BytesN<32>, args: Vec<Val>| {
            let mut seed = Bytes::from_array(&env, &salt.to_array());
            seed.push_back(part);
            seed.append(&soroban_sdk::xdr::ToXdr::to_xdr(admin.clone(), &env));
            let salt = env.crypto().sha256(&seed);
            env.deployer().with_current_contract(salt).deploy_v2(code.clone(), args)
        };
        let gate = deploy(0, &codes.gate, vec![&env, config.into_val(&env)]);
        let vault = deploy(1, &codes.vault, vec![&env, gate.to_val(), codes.token.to_val()]);
        let app = |part: u8, name: &str| {
            deploy(part, &codes.app, vec![&env, String::from_str(&env, name).to_val(), vault.to_val()])
        };
        let (shop, club, lender) = (app(2, "Shop"), app(3, "Club"), app(4, "Lender"));
        Town { gate, vault, shop, club, lender }
    }
}
