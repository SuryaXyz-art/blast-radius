#![no_std]
//! Makes several calls in one transaction, in order. Testnet has no public contract for this, so we bring one.
//! It uses the same layout as Creit Tech's Stellar Router v1 on mainnet, so the engine treats both alike.

use soroban_sdk::{contract, contractimpl, vec, Address, Env, Symbol, Val, Vec};

#[contract]
pub struct Runner;

#[contractimpl]
impl Runner {
    /// Each entry is (contract, function, arguments, may_fail).
    pub fn exec(env: Env, caller: Address, invocations: Vec<(Address, Symbol, Vec<Val>, bool)>) -> Vec<Val> {
        caller.require_auth();
        let mut results: Vec<Val> = vec![&env];
        for (contract, function, args, may_fail) in invocations {
            if may_fail {
                results.push_back(match env.try_invoke_contract::<Val, soroban_sdk::Error>(&contract, &function, args) {
                    Ok(Ok(value)) => value,
                    Err(Ok(error)) => error.to_val(),
                    _ => ().into(),
                });
            } else {
                results.push_back(env.invoke_contract(&contract, &function, args));
            }
        }
        results
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{testutils::Address as _, IntoVal, TryIntoVal};

    #[contract]
    pub struct Target;
    #[contractimpl]
    impl Target {
        pub fn add(a: u32, b: u32) -> u32 {
            a.checked_add(b).unwrap()
        }
    }

    #[test]
    fn runs_in_order_and_stops_unless_failure_is_allowed() {
        let env = Env::default();
        env.mock_all_auths();
        let runner = RunnerClient::new(&env, &env.register(Runner, ()));
        let target = env.register(Target, ());
        let caller = Address::generate(&env);
        let call = |a: u32, b: u32, may_fail: bool| {
            let args: Vec<Val> = vec![&env, a.into_val(&env), b.into_val(&env)];
            (target.clone(), Symbol::new(&env, "add"), args, may_fail)
        };
        let out = runner.exec(&caller, &vec![&env, call(1, 2, false), call(u32::MAX, 1, true), call(3, 4, false)]);
        let first: u32 = out.get_unchecked(0).try_into_val(&env).unwrap();
        let last: u32 = out.get_unchecked(2).try_into_val(&env).unwrap();
        assert_eq!((first, last, out.len()), (3, 7, 3));
        assert!(runner.try_exec(&caller, &vec![&env, call(u32::MAX, 1, false)]).is_err());
    }
}
