import { Address, hash, StrKey, xdr, type rpc, type Transaction } from '@stellar/stellar-sdk';
import { toHex, type ContractState, type Gateway, type RootCall } from '../src/gateway.js';
import type { NetworkConfig } from '../src/networks.js';
import type { Call } from '../src/types.js';

export const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
export const account = (n: number) => StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(n));
export const addr = (a: string) => new Address(a).toScVal();

const T = xdr.ScSpecTypeDef;
export const TYPES = {
  Address: T.scSpecTypeAddress(),
  U32: T.scSpecTypeU32(),
  I128: T.scSpecTypeI128(),
  Hash: T.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 32 })),
};
type TypeName = keyof typeof TYPES;

/** Smallest file that carries a contract description, which is all the engine reads from code. */
export function codeWith(functions: Record<string, [inputs: TypeName[], output?: TypeName]>): Uint8Array {
  const entries = Object.entries(functions).map(([name, [inputs, output]]) =>
    xdr.ScSpecEntry.scSpecEntryFunctionV0(new xdr.ScSpecFunctionV0({
      doc: '',
      name,
      inputs: inputs.map((type, i) => new xdr.ScSpecFunctionInputV0({ doc: '', name: `arg${i}`, type: TYPES[type] })),
      outputs: output ? [TYPES[output]] : [],
    })).toXdr(),
  );
  const title = new TextEncoder().encode('contractspecv0');
  const body = [title.length, ...title, ...entries.flatMap((e) => [...e])];
  const size: number[] = [];
  for (let n = body.length; ; n >>>= 7) {
    size.push(n > 127 ? (n & 127) | 128 : n);
    if (n <= 127) break;
  }
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, ...size, ...body]);
}

export const hashOf = (code: Uint8Array) => toHex(hash(code));

/** What happens when `call` runs while the target has `code`. */
export type Script = (code: string, call: Call, run: number) => {
  value?: xdr.ScVal;
  error?: { contract: string; code: number };
  /** Errors that the called app swallows. */
  swallowed?: { contract: string; code: number }[];
  /** Calls made inside. */
  inner?: { from: string; to: string; fn: string }[];
  saves?: boolean;
};

const event = (source: string | null, topics: xdr.ScVal[], type = xdr.ContractEventType.diagnostic) =>
  new xdr.DiagnosticEvent({
    inSuccessfulContractCall: true,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: source ? new xdr.ContractId(StrKey.decodeContract(source)) : null,
      type,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() })),
    } as never),
  });

export const callEvent = (from: string | null, to: string, fn: string, type?: xdr.ContractEventType) =>
  event(from, [xdr.ScVal.scvSymbol('fn_call'), xdr.ScVal.scvBytes(StrKey.decodeContract(to)), xdr.ScVal.scvSymbol(fn)], type);
export const errorEvent = (source: string, code: number, type?: xdr.ContractEventType) =>
  event(source, [xdr.ScVal.scvSymbol('error'), xdr.ScVal.scvError(xdr.ScError.sceContract(code))], type);

export const RUNNER = id(200);
export const SPARE = id(201);
export const TARGET = id(1);
export const NETWORK: NetworkConfig = {
  name: 'testnet', passphrase: 'test', rpcUrls: ['http://localhost:1'], runners: [{ id: RUNNER, layout: 'router-v1' }],
};

/** A tiny pretend network. It unpacks the same transactions the real one would receive. */
export class FakeChain implements Gateway {
  readonly lanes = 1;
  readonly codes = new Map<string, Uint8Array>();
  readonly runnerCode = codeWith({ exec: [[]] });
  readonly simulated: Call[][] = [];
  /** Which multi-call contract each simulation went through. */
  readonly through: string[] = [];
  history: RootCall[] = [];
  storage: ContractState['storage'] = [];
  /** Code hashes the target refuses, with the error number. */
  refuses = new Map<string, number>();
  private readonly runs = new Map<string, number>();

  constructor(public liveCode: Uint8Array, private readonly script: Script) {
    for (const code of [liveCode, this.runnerCode]) this.codes.set(hashOf(code), code);
  }

  upload(code: Uint8Array): string {
    this.codes.set(hashOf(code), code);
    return hashOf(code);
  }

  record(call: Call, txHash = `tx${this.history.length}`): void {
    this.history.push({ call, txHash, ledger: 5_000 + this.history.length, account: account(9) });
  }

  ledgerRange = async () => ({ oldest: 1_000, latest: 9_000 });
  events = async () => this.history.map(({ txHash, ledger }) => ({ txHash, ledger }));
  rootCall = async (txHash: string) => this.history.find((c) => c.txHash === txHash) ?? null;
  code = async (h: string) => this.codes.get(h) ?? null;
  contract = async (c: string): Promise<ContractState | null> =>
    c === TARGET ? { codeHash: hashOf(this.liveCode), storage: this.storage }
    : c === RUNNER || c === SPARE ? { codeHash: hashOf(this.runnerCode), storage: [] }
    : null;

  async simulate(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse> {
    const { calls, runner } = unpack(tx);
    this.through.push(runner);
    this.simulated.push(calls);
    let code = hashOf(this.liveCode);
    const events: xdr.DiagnosticEvent[] = [callEvent(null, RUNNER, 'exec')];
    const values: xdr.ScVal[] = [];
    let saves = false;
    const base = { id: '1', latestLedger: 9_000, events, _parsed: true };
    for (const call of calls) {
      events.push(callEvent(RUNNER, call.contract, call.fn));
      const next = call.contract === TARGET ? call.args.find((a) => a.type === 'scvBytes') : undefined;
      if (call.fn === 'upgrade' && next?.type === 'scvBytes') {
        const wanted = toHex(next.bytes.value);
        const refusal = this.refuses.get(wanted);
        if (refusal !== undefined) {
          events.push(errorEvent(TARGET, refusal));
          return { ...base, error: `HostError: Error(Contract, #${refusal})` };
        }
        code = wanted;
        values.push(xdr.ScVal.scvVoid());
        continue;
      }
      const key = `${code}|${call.contract}|${call.fn}`;
      const run = (this.runs.get(key) ?? 0) + 1;
      this.runs.set(key, run);
      const result = this.script(code, call, run);
      for (const i of result.inner ?? []) events.push(callEvent(i.from, i.to, i.fn));
      for (const e of result.swallowed ?? []) events.push(errorEvent(e.contract, e.code));
      if (result.error) {
        events.push(errorEvent(result.error.contract, result.error.code));
        return { ...base, error: `HostError: Error(Contract, #${result.error.code})` };
      }
      saves ||= result.saves ?? false;
      values.push(result.value ?? xdr.ScVal.scvVoid());
    }
    return {
      ...base,
      transactionData: undefined as never,
      minResourceFee: '1',
      result: { auth: [], retval: xdr.ScVal.scvVec(values) },
      stateChanges: saves ? [{ type: 2, key: { type: 'contractData' }, before: null, after: { data: { toXdr: () => 'x' } } } as never] : [],
    };
  }
}

function unpack(tx: Transaction): { calls: Call[]; runner: string } {
  const op = tx.operations[0] as unknown as { func: xdr.HostFunction };
  if (op.func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call');
  const list = op.func.invokeContract.args[1];
  if (list?.type !== 'scvVec') throw new Error('no list of calls');
  const calls = (list.vec ?? []).map((item) => {
    if (item.type !== 'scvVec') throw new Error('bad entry');
    const [to, fn, args, mayFail] = item.vec ?? [];
    if (fn?.type !== 'scvSymbol' || args?.type !== 'scvVec') throw new Error('bad entry');
    if (mayFail?.type === 'scvBool' && mayFail.b) throw new Error('failures must never be allowed');
    return { contract: Address.fromScVal(to!).toString(), fn: fn.sym.toString(), args: [...(args.vec ?? [])] };
  });
  return { calls, runner: Address.fromScAddress(op.func.invokeContract.contractAddress).toString() };
}

