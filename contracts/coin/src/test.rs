//! The same story with Stellar's own asset contract and with the stand-in. Every answer and every refusal must match.
extern crate std;
use super::*;
use soroban_sdk::{testutils::Address as _, token::{Client, StellarAssetClient}, Error as AnyError, InvokeError};
use std::{format, string::String as Text, vec::Vec};

/// The error number, or the answer.
fn told<T: core::fmt::Debug, E>(result: Result<Result<T, E>, Result<AnyError, InvokeError>>) -> Text {
    match result {
        Ok(Ok(value)) => format!("{value:?}"),
        Ok(Err(_)) => "strange answer".into(),
        Err(Ok(error)) => format!("refused with {}", error.get_code()),
        Err(Err(_)) => "crashed".into(),
    }
}

fn story(env: &Env, asset: &Address, [ann, ben, shop]: &[Address; 3]) -> Vec<Text> {
    let coin = Client::new(env, asset);
    let later = env.ledger().sequence() + 100;
    std::vec![
        told(coin.try_transfer(ann, ben, &30)),
        told(coin.try_transfer(ann, ben, &71)),
        told(coin.try_transfer(ann, ben, &-1)),
        told(coin.try_transfer(ben, ben, &5)),
        told(coin.try_transfer_from(shop, ann, shop, &1)),
        told(coin.try_approve(ann, shop, &20, &later)),
        told(coin.try_allowance(ann, shop)),
        told(coin.try_transfer_from(shop, ann, shop, &15)),
        told(coin.try_transfer_from(shop, ann, shop, &6)),
        told(coin.try_burn_from(shop, ann, &5)),
        told(coin.try_burn(ben, &10)),
        told(coin.try_burn(ben, &21)),
        told(StellarAssetClient::new(env, asset).try_mint(shop, &1)),
        told(coin.try_balance(ann)),
        told(coin.try_balance(ben)),
        told(coin.try_balance(shop)),
        told(coin.try_decimals()),
    ]
}

#[test]
fn behaves_like_the_asset_contract_of_stellar() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let people = [(); 3].map(|()| Address::generate(&env));
    let real = env.register_stellar_asset_contract_v2(admin.clone()).address();
    StellarAssetClient::new(&env, &real).mint(&people[0], &100);

    // The stand-in never sees a constructor. It gets its data from a blueprint.
    let copy = env.register(Coin, ());
    env.as_contract(&copy, || {
        let word = String::from_str(&env, "aaa");
        env.storage().instance().set(&InstanceDataKey::Admin, &admin);
        env.storage().instance().set(&METADATA, &Metadata { decimal: 7, name: word.clone(), symbol: word });
        change(&env, &people[0], 100).unwrap();
    });
    let expected = story(&env, &real, &people);
    assert_eq!(story(&env, &copy, &people), expected);
    assert!(expected.contains(&"refused with 10".into()) && expected.contains(&"refused with 9".into()));
}
