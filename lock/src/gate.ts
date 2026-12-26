import { Address, Operation, scValToNative, xdr, type Keypair } from '@stellar/stellar-sdk';
import { BlastError, hashReport, type Report } from '@blast-radius/engine';
import { Refused, type Receipt, type Sender } from './send.js';

export interface GateConfig {
  admin: string;
  /** Ed25519 public key of the approval board. */
  board: Uint8Array;
  witnessA: string;
  witnessB: string;
}

export interface Proposal {
  id: number;
  target: string;
  codeHash: string;
  testsHash: string;
  /** Last ledger on which the proposal can be carried out. */
  expires: number;
  reportA: string | null;
  reportB: string | null;
  boardApproved: boolean;
}

/** The gate's own errors, in plain words. The numbers match `Error` in contracts/gate/src/lib.rs. */
const REFUSALS: Record<number, string> = {
  1: 'Another proposal is still open.',
  2: 'There is no open proposal. An approval works only once.',
  3: 'This does not match the open proposal.',
  4: 'The proposal has expired.',
  5: 'The expiry date is in the past or too far away.',
  6: 'This account is not one of the two witnesses.',
  7: 'This witness has already spoken.',
  8: 'Two witnesses must pass the crash test first.',
  9: 'The approval board has not signed.',
  10: 'The two witnesses must be different.',
};

const hexToVal = (hex: string) => xdr.ScVal.scvBytes(bytes(hex));
export const bytes = (hex: string) => {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) throw new BlastError('BAD_INPUT', `"${hex}" is not a hexadecimal value.`);
  return Uint8Array.from(hex.match(/../g)!, (b) => Number.parseInt(b, 16));
};
export const hex = (value: Uint8Array) => Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('');
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const address = (id: string) => new Address(id).toScVal();

export class Gate {
  constructor(private readonly sender: Sender, readonly id: string) {}

  async config(): Promise<GateConfig> {
    const c = scValToNative(await this.read('config')) as { admin: string; board: Uint8Array; witness_a: string; witness_b: string };
    return { admin: c.admin, board: c.board, witnessA: c.witness_a, witnessB: c.witness_b };
  }

  async open(): Promise<Proposal | null> {
    const p = scValToNative(await this.read('open')) as null | {
      id: number; target: string; code_hash: Uint8Array; tests_hash: Uint8Array; expires: number;
      report_a: Uint8Array | null; report_b: Uint8Array | null; board_approved: boolean;
    };
    return p && {
      id: p.id, target: p.target, codeHash: hex(p.code_hash), testsHash: hex(p.tests_hash), expires: p.expires,
      reportA: p.report_a && hex(p.report_a), reportB: p.report_b && hex(p.report_b), boardApproved: p.board_approved,
    };
  }

  /** `ledgers` is how long the proposal stays open. One ledger is about five seconds. */
  async propose(admin: Keypair, target: string, codeHash: string, testsHash: string, ledgers = 17_280): Promise<{ id: number } & Receipt> {
    const { sequence } = await this.sender.api.getLatestLedger();
    const receipt = await this.write(admin, 'propose', address(target), hexToVal(codeHash), hexToVal(testsHash), u32(sequence + ledgers));
    return { ...receipt, id: scValToNative(receipt.value!) as number };
  }

  /**
   * Passes a proposal, but only on the strength of a report the witness made itself.
   * A report that is not a clean pass is refused here, unless a person has looked at it.
   */
  async witness(witness: Keypair, proposal: Proposal, report: Report, options: { reviewed?: boolean } = {}): Promise<Receipt> {
    if (report.contract !== proposal.target || report.newCode !== proposal.codeHash || report.testsHash !== proposal.testsHash) {
      throw new BlastError('BAD_INPUT', 'This report is about something else than the proposal.', 'Run the crash test with the plan of the proposal.');
    }
    if (report.outcome !== 'holds' && !(report.outcome === 'review' && options.reviewed)) {
      throw new Refused(null, `The witness refuses. ${report.summary}`);
    }
    return this.write(witness, 'witness', u32(proposal.id), address(witness.publicKey()),
      hexToVal(report.newCode), hexToVal(report.testsHash), hexToVal(hashReport(report)));
  }

  /** The 32 bytes that the board must sign. */
  async digest(id: number): Promise<Uint8Array> {
    return scValToNative(await this.read('digest', u32(id))) as Uint8Array;
  }

  approve(payer: Keypair, id: number, signature: Uint8Array): Promise<Receipt> {
    return this.write(payer, 'approve', u32(id), xdr.ScVal.scvBytes(signature));
  }

  execute(payer: Keypair, id: number): Promise<Receipt> {
    return this.write(payer, 'execute', u32(id));
  }

  cancel(admin: Keypair, id: number): Promise<Receipt> {
    return this.write(admin, 'cancel', u32(id));
  }

  private read(fn: string, ...args: xdr.ScVal[]) {
    return plain(this.sender.ask(Operation.invokeContractFunction({ contract: this.id, function: fn, args }), NOBODY));
  }

  private write(signer: Keypair, fn: string, ...args: xdr.ScVal[]) {
    return plain(this.sender.send(signer, Operation.invokeContractFunction({ contract: this.id, function: fn, args })));
  }
}

const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

/** Turns the gate's error numbers into sentences. */
async function plain<T>(job: Promise<T>): Promise<T> {
  try {
    return await job;
  } catch (error) {
    if (error instanceof Refused) {
      if (error.code !== null && REFUSALS[error.code]) throw new Refused(error.code, REFUSALS[error.code]!);
      if (/Error\(Crypto/.test(error.message)) throw new Refused(null, 'The signature is not from the approval board, or it is for something else.');
    }
    throw error;
  }
}
