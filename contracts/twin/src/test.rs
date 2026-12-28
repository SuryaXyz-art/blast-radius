//! These tests use the finished code files, the same ones that are on testnet.
use super::*;
use soroban_sdk::{testutils::Address as _, token, vec, Address, Bytes, IntoVal, Symbol};

mod vault {
    soroban_sdk::contractimport!(file = "../wasm/blast_vault.wasm");
}
const TWIN: &[u8] = include_bytes!("../../wasm/blast_twin.wasm");
const VAULT_V2: &[u8] = include_bytes!("../../wasm/blast_vault_v2_bad.wasm");

#[test]
fn a_copy_has_the_same_code_and_data_and_a_life_of_its_own() {
    let env = Env::default();
    env.mock_all_auths();
    let (admin, user) = (Address::generate(&env), Address::generate(&env));
    let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
    token::StellarAssetClient::new(&env, &token).mint(&user, &1_000);
    let original = vault::Client::new(&env, &env.register(vault::WASM, (&admin, &token)));
    original.deposit(&user, &600);

    // What a server of Stellar tells about the original.
    let named = |name: &str| vec![&env, Symbol::new(&env, name).to_val()].to_val();
    let balance = vec![&env, Symbol::new(&env, "Balance").to_val(), user.to_val()].to_val();
    let Some(Executable::Wasm(code)) = original.address.executable() else { panic!() };
    let salt = BytesN::from_array(&env, &[7; 32]);
    let blueprint = Blueprint {
        salt: salt.clone(),
        code,
        instance: vec![&env, (named("Admin"), admin.to_val()), (named("Token"), token.to_val()), (named("Total"), 600i128.into_val(&env))],
        persistent: vec![&env, (balance, 600i128.into_val(&env))],
        temporary: vec![&env, (named("Note"), 1u32.into())],
    };

    let workshop = TwinClient::new(&env, &env.register(TWIN, (None::<Blueprint>,)));
    workshop.build(&vec![&env, blueprint]);
    let address = env.deployer().with_address(workshop.address.clone(), salt).deployed_address();
    let copy = vault::Client::new(&env, &address);
    assert_eq!(copy.address.executable(), original.address.executable());
    assert_eq!((copy.balance(&user), copy.total(), copy.admin(), copy.token()), (600, 600, admin.clone(), token));

    // New code in the copy: everybody's money is gone there, and the original does not notice.
    let v2 = env.deployer().upload_contract_wasm(Bytes::from_slice(&env, VAULT_V2));
    copy.upgrade(&v2, &admin);
    assert_eq!((copy.balance(&user), original.balance(&user)), (0, 600));
}
