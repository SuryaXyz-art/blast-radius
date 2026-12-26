extern crate std;
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::{Events as _, Ledger};

struct Bench {
    env: Env,
    book: BookClient<'static>,
    board: SigningKey,
}

const PROJECT: u64 = 515_646_831;

fn setup() -> Bench {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let board = SigningKey::from_bytes(&[9; 32]);
    let book = open_book(&env, &board);
    Bench { env, book, board }
}

fn open_book(env: &Env, board: &SigningKey) -> BookClient<'static> {
    BookClient::new(env, &env.register(Book, (BytesN::from_array(env, &board.verifying_key().to_bytes()),)))
}

impl Bench {
    fn version(&self, n: u8) -> BytesN<20> {
        BytesN::from_array(&self.env, &[n; 20])
    }
    /// What a press on the board gives for this step.
    fn press(&self, project: u64, from: u8, to: u8) -> BytesN<64> {
        self.press_with(&self.board, &self.book, project, from, to)
    }
    fn press_with(&self, key: &SigningKey, book: &BookClient, project: u64, from: u8, to: u8) -> BytesN<64> {
        let digest = book.digest(&project, &self.version(from), &self.version(to));
        BytesN::from_array(&self.env, &key.sign(&digest.to_array()).to_bytes())
    }
    fn approved(&self, project: u64, from: u8, to: u8) -> bool {
        self.book.approval(&project, &self.version(from), &self.version(to)).is_some()
    }
}

#[test]
fn a_press_approves_exactly_one_step() {
    let t = setup();
    assert!(!t.approved(PROJECT, 1, 2));
    let signature = t.press(PROJECT, 1, 2);
    t.book.approve(&PROJECT, &t.version(1), &t.version(2), &signature);
    assert_eq!(t.env.events().all().events().len(), 1);
    assert_eq!(t.book.approval(&PROJECT, &t.version(1), &t.version(2)), Some(Approval { at: 1_000, signature }));

    assert!(!t.approved(PROJECT, 1, 3), "a later change needs its own press");
    assert!(!t.approved(PROJECT, 2, 1), "so does the way back to the old version");
    assert!(!t.approved(PROJECT, 3, 2), "and the same version on top of another one");
    assert!(!t.approved(PROJECT + 1, 1, 2), "and the same step in another project");
}

#[test]
fn refuses_every_signature_that_is_not_from_this_board_for_this_step() {
    let t = setup();
    let approve = |signature: BytesN<64>| t.book.try_approve(&PROJECT, &t.version(1), &t.version(2), &signature).is_ok();
    let thief = SigningKey::from_bytes(&[7; 32]);
    let other_book = open_book(&t.env, &t.board);

    assert!(!approve(BytesN::from_array(&t.env, &[0; 64])), "no signature at all");
    assert!(!approve(t.press_with(&thief, &t.book, PROJECT, 1, 2)), "another board");
    assert!(!approve(t.press(PROJECT, 1, 3)), "a press for another change");
    assert!(!approve(t.press(PROJECT, 2, 1)), "a press for the way back");
    assert!(!approve(t.press(PROJECT + 1, 1, 2)), "a press for another project");
    assert!(!approve(t.press_with(&t.board, &other_book, PROJECT, 1, 2)), "a press for another book");
    let here = t.press(PROJECT, 1, 2);
    t.env.ledger().set_network_id([1; 32]);
    assert!(!approve(here), "a press for another network");
    assert!(!t.approved(PROJECT, 1, 2));
}

#[test]
fn a_second_press_changes_nothing() {
    let t = setup();
    let (from, to, signature) = (t.version(1), t.version(2), t.press(PROJECT, 1, 2));
    t.book.approve(&PROJECT, &from, &to, &signature);
    t.env.ledger().set_timestamp(2_000);
    t.book.approve(&PROJECT, &from, &to, &signature);
    assert_eq!(t.book.approval(&PROJECT, &from, &to).unwrap().at, 1_000);
}

/// Other programs build these 32 bytes themselves, without this contract. See guard/owner-button.mjs.
#[test]
fn the_signed_bytes_are_built_as_documented() {
    let t = setup();
    t.env.ledger().set_network_id([5; 32]);
    let address = t.book.address.clone().to_xdr(&t.env);
    assert_eq!(address.len(), 40);
    let mut id = [0u8; 40];
    address.copy_into_slice(&mut id);
    let bytes = [&b"blast_radius_github_v1"[..], &[5; 32], &id[8..], &PROJECT.to_be_bytes(), &[1; 20], &[2; 20]].concat();
    assert_eq!(bytes.len(), 22 + 32 + 32 + 8 + 20 + 20);
    let by_hand = t.env.crypto().sha256(&Bytes::from_slice(&t.env, &bytes)).to_bytes();
    assert_eq!(t.book.digest(&PROJECT, &t.version(1), &t.version(2)), by_hand);
}
