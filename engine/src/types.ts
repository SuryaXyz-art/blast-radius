import type { xdr } from '@stellar/stellar-sdk';

/** One contract call, ready to be placed in a simulation. */
export interface Call {
  contract: string;
  fn: string;
  args: xdr.ScVal[];
}

/** Where a test came from. */
export type TestSource =
  /** Replayed from a real transaction. */
  | { kind: 'real'; txHash: string; ledger: number }
  /** A read made from the contract's own description. */
  | { kind: 'read' }
  /** Supplied by the team. */
  | { kind: 'custom'; label: string };

export interface TestCase {
  id: string;
  call: Call;
  source: TestSource;
}

/** A test that can be saved, shared and run again by somebody else. */
export interface PlannedCall {
  contract: string;
  fn: string;
  /** Exact values, as base64 XDR. */
  args: string[];
  source: TestSource;
}

export interface CallEdge {
  /** Contract that made the call; null when the transaction itself did. */
  from: string | null;
  to: string;
  fn: string;
}

export interface TraceError {
  /** Contract that reported the error. */
  contract: string | null;
  /** For example "Contract #111" or "Storage MissingValue". */
  code: string;
}

/** The result of one simulated run. */
export interface RunResult {
  ok: boolean;
  ledger: number;
  /** Return value of the tested call as base64 XDR. Present only when ok. */
  value: string | null;
  /** Why the run failed. Present only when not ok. */
  error: TraceError | null;
  /** Calls made inside, without the runner itself. */
  edges: CallEdge[];
  /** Errors raised inside, even when the call reported success. */
  innerErrors: TraceError[];
  /** True when the transaction saved data. An upgrade always does, so this only means something in a plain run. */
  writes: boolean;
  /** True when the run hit a network limit, which says nothing about the code. */
  limitHit: boolean;
}

export type Verdict = 'holds' | 'breaks' | 'hidden-break' | 'changed' | 'cant-tell' | 'not-affected';

export interface TestResult {
  id: string;
  contract: string;
  fn: string;
  args: string[];
  source: TestSource;
  verdict: Verdict;
  /** One plain sentence. */
  reason: string;
  /** What the call answers with the live code and with the new code, as short text. */
  before: string | null;
  after: string | null;
  /** Functions of the tested contract that this call really reached. */
  reached: string[];
  /** Contracts that called the tested contract during this test. */
  via: string[];
  error: TraceError | null;
  ledger: number;
  /** Whether the call saves something by itself, without the upgrade. Only asked when nothing broke. */
  writes?: boolean;
}

export interface AppResult {
  contract: string;
  /** True for calls made straight to the tested contract. */
  direct: boolean;
  verdict: Verdict;
  tests: number;
  counts: Record<Verdict, number>;
}

export interface FunctionShape {
  name: string;
  inputs: string[];
  output: string;
}

export interface InterfaceDiff {
  removed: string[];
  changed: { name: string; before: string; after: string }[];
  added: string[];
  /** False when the new code has no upgrade function, so it could never be fixed. */
  canUpgradeAgain: boolean;
}

/** What a call did in a real transaction. */
export interface RealCall {
  /** The transaction on testnet. Everybody can open it. */
  tx: string;
  ok: boolean;
  /** Its answer as short text, with the addresses of the originals. */
  answer: string | null;
  error: TraceError | null;
}

/** The same call on two real copies. One has the old code, the other one has the new code. */
export interface RealResult {
  /** Id of the test. */
  id: string;
  old: RealCall;
  new: RealCall;
  verdict: Verdict;
}

/** A crash test that really happened, on copies of the contracts on testnet. */
export interface RealRun {
  startedAt: string;
  /** Transactions that made the copies and changed the code, in order. */
  setup: { step: 'people' | 'code' | 'copies' | 'upgrade'; tx: string }[];
  /** Every copied contract. The first pair is the tested contract. */
  copies: { original: string; old: string; new: string }[];
  results: RealResult[];
}

export type Outcome = 'breaks' | 'review' | 'holds' | 'no-verdict';

export interface Report {
  schema: 'blast-radius/report@1';
  createdAt: string;
  network: string;
  contract: string;
  currentCode: string;
  newCode: string;
  runner: string;
  /** How the control run was made. "plain" means the contract refuses its own code again. */
  control: 'same-code' | 'plain';
  outcome: Outcome;
  summary: string;
  counts: Record<Verdict, number>;
  interface: InterfaceDiff;
  coverage: { reached: string[]; notReached: string[] };
  apps: AppResult[];
  tests: TestResult[];
  scanned: { fromLedger: number; toLedger: number; transactions: number };
  testedAtLedger: { min: number; max: number };
  notes: string[];
  /** What puts the new code in: the upgrade, and the steps that were given for after it. */
  upgrade: Omit<PlannedCall, 'source'>[];
  /** Every call that was tested, ready for a second witness. In the same order as `tests`. */
  plan: PlannedCall[];
  /** Fingerprint of the plan: which calls were made, not how they ended. */
  testsHash: string;
  /** Present when the calls were also made for real, on copies. */
  real?: RealRun;
}
