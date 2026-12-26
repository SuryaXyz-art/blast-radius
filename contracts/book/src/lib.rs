#![no_std]
//! The approval book. It lists every change to a GitHub project that its owner approved with a press on the board.
//! Nobody can add a line without the board, and nobody can take one out: there is no admin and no upgrade.
//!
//! A change is a step from one version of all files to the next one. Git has a fingerprint for every version, the
//! tree hash. So an approval fits exactly one step: not a later change, and not the way back to an old version.

use soroban_sdk::{contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Bytes, BytesN, Env};

#[contracttype]
enum Key {
    Board,
    /// The 32 bytes that the board signed.
    Step(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approval {
    /// When it arrived here, in seconds since 1970.
    pub at: u64,
    /// Kept, so that anybody can check it again without trusting this contract or a server.
    /// It is stored last: a program without any library finds it in the last 64 bytes of the record.
    pub signature: BytesN<64>,
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub project: u64,
    pub from: BytesN<20>,
    pub to: BytesN<20>,
}

/// SHA-256 of: "blast_radius_github_v1", the network, this book, the project, the old version, the new version.
/// Every part has a fixed length, so two different steps can never look the same.
fn digest_of(env: &Env, project: u64, from: &BytesN<20>, to: &BytesN<20>) -> BytesN<32> {
    let mut body = Bytes::from_slice(env, b"blast_radius_github_v1");
    body.append(&env.ledger().network_id().into());
    // The first 8 bytes only say "this is a contract address".
    body.append(&env.current_contract_address().to_xdr(env).slice(8..));
    body.extend_from_array(&project.to_be_bytes());
    body.append(from.as_ref());
    body.append(to.as_ref());
    env.crypto().sha256(&body).to_bytes()
}

#[contract]
pub struct Book;

#[contractimpl]
impl Book {
    pub fn __constructor(env: Env, board: BytesN<32>) {
        let longest = env.storage().max_ttl();
        env.storage().instance().set(&Key::Board, &board);
        env.storage().instance().extend_ttl(longest, longest);
    }

    /// Ed25519 public key of the only board that can approve here.
    pub fn board(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::Board).unwrap()
    }

    /// What the board must sign. `project` is GitHub's number for the repository, which stays the same after a rename.
    pub fn digest(env: Env, project: u64, from: BytesN<20>, to: BytesN<20>) -> BytesN<32> {
        digest_of(&env, project, &from, &to)
    }

    /// Writes one line. Anybody may deliver the signature, because only the board can make it.
    pub fn approve(env: Env, project: u64, from: BytesN<20>, to: BytesN<20>, signature: BytesN<64>) {
        let digest = digest_of(&env, project, &from, &to);
        // Stops the whole transaction when the signature is wrong.
        env.crypto().ed25519_verify(&Self::board(env.clone()), &digest.clone().into(), &signature);

        let (key, storage, longest) = (Key::Step(digest), env.storage().persistent(), env.storage().max_ttl());
        // A second press changes nothing. The first date stays.
        if !storage.has(&key) {
            storage.set(&key, &Approval { at: env.ledger().timestamp(), signature });
            Approved { project, from, to }.publish(&env);
        }
        storage.extend_ttl(&key, longest, longest);
        env.storage().instance().extend_ttl(longest, longest);
    }

    pub fn approval(env: Env, project: u64, from: BytesN<20>, to: BytesN<20>) -> Option<Approval> {
        env.storage().persistent().get(&Key::Step(digest_of(&env, project, &from, &to)))
    }
}

#[cfg(test)]
mod test;
