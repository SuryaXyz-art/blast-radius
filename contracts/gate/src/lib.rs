#![no_std]
//! The approval lock. A contract that makes this gate its admin can only be upgraded when:
//!
//! 1. two different witnesses passed exactly this code with exactly this list of tests,
//! 2. the approval board signed exactly this proposal,
//! 3. the proposal is still open, not expired and not used.
//!
//! Limits: no emergency bypass, and no recovery if the board is lost. Testnet only, not audited.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, BytesN, Env, Symbol,
};

#[contractclient(name = "UpgradeableClient")]
pub trait Upgradeable {
    fn upgrade(env: Env, new_wasm_hash: BytesN<32>, operator: Address);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyOpen = 1,
    NothingOpen = 2,
    WrongProposal = 3,
    Expired = 4,
    BadExpiry = 5,
    NotAWitness = 6,
    AlreadyWitnessed = 7,
    NeedsTwoWitnesses = 8,
    NeedsBoard = 9,
    WitnessesMustDiffer = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    /// Ed25519 public key of the approval board.
    pub board: BytesN<32>,
    pub witness_a: Address,
    pub witness_b: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub id: u32,
    pub target: Address,
    pub code_hash: BytesN<32>,
    /// Fingerprint of the list of calls that both witnesses must test.
    pub tests_hash: BytesN<32>,
    /// Last ledger on which this can be carried out.
    pub expires: u32,
    /// Fingerprints of the two reports.
    pub report_a: Option<BytesN<32>>,
    pub report_b: Option<BytesN<32>>,
    pub board_approved: bool,
}

#[contracttype]
enum Key {
    Config,
    Count,
    Open,
}

#[contractevent]
pub struct Proposed {
    #[topic]
    pub id: u32,
    pub target: Address,
    pub code_hash: BytesN<32>,
}

#[contractevent]
pub struct Witnessed {
    #[topic]
    pub id: u32,
    #[topic]
    pub witness: Address,
    pub report_hash: BytesN<32>,
}

#[contractevent]
pub struct BoardApproved {
    #[topic]
    pub id: u32,
}

#[contractevent]
pub struct Upgraded {
    #[topic]
    pub id: u32,
    pub target: Address,
    pub code_hash: BytesN<32>,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub id: u32,
}

/// About 30 days. Longer would leave old approvals lying around.
const LONGEST: u32 = 30 * 17_280;

fn open(env: &Env, id: u32) -> Result<Proposal, Error> {
    let p: Proposal = env.storage().instance().get(&Key::Open).ok_or(Error::NothingOpen)?;
    if p.id != id {
        return Err(Error::WrongProposal);
    }
    if env.ledger().sequence() > p.expires {
        return Err(Error::Expired);
    }
    Ok(p)
}

fn save(env: &Env, p: &Proposal) {
    env.storage().instance().set(&Key::Open, p);
    env.storage().instance().extend_ttl(LONGEST, 2 * LONGEST);
}

/// The 32 bytes the board signs. They name the network, this gate and every part of the proposal,
/// so a signature is worthless anywhere else.
fn digest_of(env: &Env, p: &Proposal) -> BytesN<32> {
    let body = (
        Symbol::new(env, "blast_radius_v1"),
        env.ledger().network_id(),
        env.current_contract_address(),
        p.id,
        p.target.clone(),
        p.code_hash.clone(),
        p.tests_hash.clone(),
        p.expires,
    );
    env.crypto().sha256(&body.to_xdr(env)).to_bytes()
}

#[contract]
pub struct Gate;

#[contractimpl]
impl Gate {
    pub fn __constructor(env: Env, config: Config) -> Result<(), Error> {
        if config.witness_a == config.witness_b {
            return Err(Error::WitnessesMustDiffer);
        }
        env.storage().instance().set(&Key::Config, &config);
        Ok(())
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    /// The proposal that is open now, if any. An expired one is still shown until it is replaced.
    pub fn open(env: Env) -> Option<Proposal> {
        env.storage().instance().get(&Key::Open)
    }

    /// Opens a proposal and returns its number. Only one can be open.
    pub fn propose(env: Env, target: Address, code_hash: BytesN<32>, tests_hash: BytesN<32>, expires: u32) -> Result<u32, Error> {
        Self::config(env.clone()).admin.require_auth();
        let now = env.ledger().sequence();
        if let Some(p) = Self::open(env.clone()) {
            if now <= p.expires {
                return Err(Error::AlreadyOpen);
            }
        }
        if expires <= now || expires - now > LONGEST {
            return Err(Error::BadExpiry);
        }
        let id = env.storage().instance().get(&Key::Count).unwrap_or(0u32) + 1;
        env.storage().instance().set(&Key::Count, &id);
        let (report_a, report_b) = (None, None);
        save(&env, &Proposal { id, target: target.clone(), code_hash: code_hash.clone(), tests_hash, expires, report_a, report_b, board_approved: false });
        Proposed { id, target, code_hash }.publish(&env);
        Ok(id)
    }

    /// A witness says: I ran these tests on this code myself, and nothing broke.
    /// It repeats both fingerprints, so it can not pass something else than it tested.
    pub fn witness(
        env: Env, id: u32, witness: Address, code_hash: BytesN<32>, tests_hash: BytesN<32>, report_hash: BytesN<32>,
    ) -> Result<(), Error> {
        witness.require_auth();
        let mut p = open(&env, id)?;
        if p.code_hash != code_hash || p.tests_hash != tests_hash {
            return Err(Error::WrongProposal);
        }
        let config = Self::config(env.clone());
        let report = if witness == config.witness_a {
            &mut p.report_a
        } else if witness == config.witness_b {
            &mut p.report_b
        } else {
            return Err(Error::NotAWitness);
        };
        if report.is_some() {
            return Err(Error::AlreadyWitnessed);
        }
        *report = Some(report_hash.clone());
        save(&env, &p);
        Witnessed { id, witness, report_hash }.publish(&env);
        Ok(())
    }

    /// What the board must sign for the open proposal.
    pub fn digest(env: Env, id: u32) -> Result<BytesN<32>, Error> {
        Ok(digest_of(&env, &open(&env, id)?))
    }

    /// Accepts the board's signature. Anybody may deliver it, because only the board can make it.
    /// Both witnesses come first: the board has no screen, so nobody should touch it for untested code.
    pub fn approve(env: Env, id: u32, signature: BytesN<64>) -> Result<(), Error> {
        let mut p = open(&env, id)?;
        if p.report_a.is_none() || p.report_b.is_none() {
            return Err(Error::NeedsTwoWitnesses);
        }
        // Stops the whole transaction when the signature is wrong.
        env.crypto().ed25519_verify(&Self::config(env.clone()).board, &digest_of(&env, &p).into(), &signature);
        p.board_approved = true;
        save(&env, &p);
        BoardApproved { id }.publish(&env);
        Ok(())
    }

    /// Carries out the upgrade, once.
    pub fn execute(env: Env, id: u32) -> Result<(), Error> {
        let p = open(&env, id)?;
        if p.report_a.is_none() || p.report_b.is_none() {
            return Err(Error::NeedsTwoWitnesses);
        }
        if !p.board_approved {
            return Err(Error::NeedsBoard);
        }
        env.storage().instance().remove(&Key::Open);
        UpgradeableClient::new(&env, &p.target).upgrade(&p.code_hash, &env.current_contract_address());
        Upgraded { id, target: p.target, code_hash: p.code_hash }.publish(&env);
        Ok(())
    }

    pub fn cancel(env: Env, id: u32) -> Result<(), Error> {
        Self::config(env.clone()).admin.require_auth();
        let p = Self::open(env.clone()).ok_or(Error::NothingOpen)?;
        if p.id != id {
            return Err(Error::WrongProposal);
        }
        env.storage().instance().remove(&Key::Open);
        Cancelled { id }.publish(&env);
        Ok(())
    }
}

#[cfg(test)]
mod test;
