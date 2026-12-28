#![no_std]
//! Testnet only. Makes real copies of contracts: the same code and the same saved data, at new addresses.
//!
//! A contract can only write its own storage. So every copy starts its life as this contract, takes over the saved
//! data, and then replaces its own code with the code of the original. From then on it is the original, with another
//! address. The crash test changes the code of such a copy, never the code of the original.

use soroban_sdk::{contract, contractimpl, contracttype, BytesN, ContractExecutable, Env, Executable, Val, Vec};

/// What one copy is made of. The new addresses are already in the data.
#[contracttype]
#[derive(Clone)]
pub struct Blueprint {
    /// Decides the address, so everybody knows it before the copy exists.
    pub salt: BytesN<32>,
    /// The code of the original. It must be on this network already.
    pub code: BytesN<32>,
    pub instance: Vec<(Val, Val)>,
    pub persistent: Vec<(Val, Val)>,
    pub temporary: Vec<(Val, Val)>,
}

const DAY: u32 = 17_280;

#[contract]
pub struct Twin;

#[contractimpl]
impl Twin {
    /// Without a blueprint, this is the workshop that makes the copies.
    pub fn __constructor(env: Env, blueprint: Option<Blueprint>) {
        let Some(blueprint) = blueprint else { return };
        let storage = env.storage();
        for (key, value) in blueprint.instance {
            storage.instance().set(&key, &value);
        }
        for (key, value) in blueprint.persistent {
            storage.persistent().set(&key, &value);
        }
        for (key, value) in blueprint.temporary {
            storage.temporary().set(&key, &value);
            storage.temporary().extend_ttl(&key, DAY, DAY);
        }
        env.deployer().update_current_contract(ContractExecutable::Wasm(blueprint.code));
    }

    /// Makes several copies in one transaction. They may already know each other's addresses.
    pub fn build(env: Env, blueprints: Vec<Blueprint>) {
        let Some(Executable::Wasm(code)) = env.current_contract_address().executable() else { panic!() };
        let this_code = ContractExecutable::Wasm(code);
        for blueprint in blueprints {
            env.deployer().with_current_contract(blueprint.salt.clone()).deploy_contract(this_code.clone(), (Some(blueprint),));
        }
    }
}

#[cfg(test)]
mod test;
