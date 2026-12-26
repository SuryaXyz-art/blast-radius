extern crate std;
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::{Address as _, Ledger};

/// Remembers which code it was given, instead of really changing its code.
mod target {
    use soroban_sdk::{contract, contractimpl, symbol_short, Address, BytesN, Env};
    #[contract]
    pub struct Target;
    #[contractimpl]
    impl Target {
        pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>, operator: Address) {
            operator.require_auth();
            env.storage().instance().set(&symbol_short!("code"), &new_wasm_hash);
        }
        pub fn code(env: Env) -> Option<BytesN<32>> {
            env.storage().instance().get(&symbol_short!("code"))
        }
    }
}

struct Bench {
    env: Env,
    gate: GateClient<'static>,
    target: target::TargetClient<'static>,
    board: SigningKey,
    a: Address,
    b: Address,
    code: BytesN<32>,
    tests: BytesN<32>,
    report: BytesN<32>,
}

fn setup() -> Bench {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(100);
    let board = SigningKey::from_bytes(&[9; 32]);
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    let config = Config {
        admin: Address::generate(&env),
        board: BytesN::from_array(&env, &board.verifying_key().to_bytes()),
        witness_a: a.clone(),
        witness_b: b.clone(),
    };
    let gate = GateClient::new(&env, &env.register(Gate, (config,)));
    let target = target::TargetClient::new(&env, &env.register(target::Target, ()));
    let bytes = |n: u8| BytesN::from_array(&env, &[n; 32]);
    let (code, tests, report) = (bytes(1), bytes(2), bytes(3));
    Bench { gate, target, board, a, b, code, tests, report, env }
}

impl Bench {
    fn propose(&self) -> u32 {
        self.gate.propose(&self.target.address, &self.code, &self.tests, &200)
    }
    fn pass(&self, id: u32, who: &Address) {
        self.gate.witness(&id, who, &self.code, &self.tests, &self.report);
    }
    fn sign(&self, id: u32, key: &SigningKey) -> BytesN<64> {
        BytesN::from_array(&self.env, &key.sign(&self.gate.digest(&id).to_array()).to_bytes())
    }
}

#[test]
fn opens_only_with_two_witnesses_and_the_board() {
    let t = setup();
    let id = t.propose();
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::NeedsTwoWitnesses)));
    t.pass(id, &t.a);
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::NeedsTwoWitnesses)));
    let early = t.sign(id, &t.board);
    assert_eq!(t.gate.try_approve(&id, &early), Err(Ok(Error::NeedsTwoWitnesses)));
    t.pass(id, &t.b);
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::NeedsBoard)));
    t.gate.approve(&id, &early);
    assert_eq!(t.target.code(), None);
    t.gate.execute(&id);
    assert_eq!(t.target.code(), Some(t.code.clone()));
}

#[test]
fn an_approval_works_once() {
    let t = setup();
    let id = t.propose();
    t.pass(id, &t.a);
    t.pass(id, &t.b);
    let signature = t.sign(id, &t.board);
    t.gate.approve(&id, &signature);
    t.gate.execute(&id);
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::NothingOpen)));

    // The same code again needs a new proposal, and the old signature does not fit it.
    let next = t.propose();
    assert_eq!(next, id + 1);
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::WrongProposal)));
    t.pass(next, &t.a);
    t.pass(next, &t.b);
    assert!(t.gate.try_approve(&next, &signature).is_err());
}

#[test]
fn refuses_wrong_witnesses() {
    let t = setup();
    let id = t.propose();
    let stranger = Address::generate(&t.env);
    assert_eq!(t.gate.try_witness(&id, &stranger, &t.code, &t.tests, &t.report), Err(Ok(Error::NotAWitness)));
    assert_eq!(t.gate.try_witness(&id, &t.a, &t.tests, &t.tests, &t.report), Err(Ok(Error::WrongProposal)));
    assert_eq!(t.gate.try_witness(&id, &t.a, &t.code, &t.code, &t.report), Err(Ok(Error::WrongProposal)));
    t.pass(id, &t.a);
    assert_eq!(t.gate.try_witness(&id, &t.a, &t.code, &t.tests, &t.report), Err(Ok(Error::AlreadyWitnessed)));
}

#[test]
fn refuses_another_board() {
    let t = setup();
    let id = t.propose();
    t.pass(id, &t.a);
    t.pass(id, &t.b);
    assert!(t.gate.try_approve(&id, &t.sign(id, &SigningKey::from_bytes(&[8; 32]))).is_err());
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::NeedsBoard)));
}

#[test]
fn expires() {
    let t = setup();
    let id = t.propose();
    t.pass(id, &t.a);
    t.pass(id, &t.b);
    t.gate.approve(&id, &t.sign(id, &t.board));
    t.env.ledger().set_sequence_number(201);
    assert_eq!(t.gate.try_execute(&id), Err(Ok(Error::Expired)));
    // An expired proposal does not block the next one.
    assert_eq!(t.gate.propose(&t.target.address, &t.code, &t.tests, &300), id + 1);
}

#[test]
fn one_at_a_time_and_cancel() {
    let t = setup();
    let id = t.propose();
    let again = |expires: u32| t.gate.try_propose(&t.target.address, &t.code, &t.tests, &expires);
    assert_eq!(again(200), Err(Ok(Error::AlreadyOpen)));
    t.gate.cancel(&id);
    assert_eq!(t.gate.open(), None);
    assert_eq!(again(100), Err(Ok(Error::BadExpiry)));
    assert_eq!(again(100 + LONGEST + 1), Err(Ok(Error::BadExpiry)));
}

#[test]
fn asks_the_right_people_for_permission() {
    let t = setup();
    let id = t.propose();
    let admin = t.gate.config().admin;
    t.env.set_auths(&[]);
    assert!(t.gate.try_cancel(&id).is_err());
    assert!(t.gate.try_propose(&t.target.address, &t.code, &t.tests, &200).is_err());
    assert!(t.gate.try_witness(&id, &t.a, &t.code, &t.tests, &t.report).is_err());
    t.env.mock_all_auths();
    t.gate.cancel(&id);
    assert_eq!(t.env.auths()[0].0, admin);
}

#[test]
#[should_panic]
fn needs_two_different_witnesses() {
    let t = setup();
    let config = Config { witness_b: t.a.clone(), ..t.gate.config() };
    t.env.register(Gate, (config,));
}
