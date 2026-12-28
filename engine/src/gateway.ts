import { rpc, StrKey, type Transaction, type xdr } from '@stellar/stellar-sdk';
import { BlastError } from './errors.js';
import type { NetworkConfig } from './networks.js';
import type { Call } from './types.js';

export interface ChainEvent {
  txHash: string;
  ledger: number;
}

export interface RootCall {
  call: Call;
  txHash: string;
  ledger: number;
  /** Account that paid for the transaction. */
  account: string | null;
}

export interface ContractState {
  codeHash: string;
  /** Instance storage: readable key name to raw value. */
  storage: { key: xdr.ScVal; val: xdr.ScVal }[];
}

/** Everything the engine needs from Stellar. All of it is read-only. */
export interface Gateway {
  /** Number of independent servers. A test stays on one of them so its runs are comparable. */
  readonly lanes: number;
  ledgerRange(): Promise<{ oldest: number; latest: number }>;
  events(contract: string, from: number, to: number, limit: number): Promise<ChainEvent[]>;
  rootCall(txHash: string): Promise<RootCall | null>;
  contract(id: string): Promise<ContractState | null>;
  code(hash: string): Promise<Uint8Array | null>;
  simulate(tx: Transaction, lane: number): Promise<rpc.Api.SimulateTransactionResponse>;
  /** Saved records, exactly as the network keeps them. Missing ones are left out. */
  entries(keys: xdr.LedgerKey[]): Promise<rpc.Api.LedgerEntryResult[]>;
}

export interface GatewayOptions {
  /** Requests in flight per server. Public servers answer 429 when pushed harder. */
  perServer?: number;
  /** Pause between requests to one server. */
  gapMs?: number;
  attempts?: number;
  /** First waiting time after a failure. It doubles each time. */
  retryMs?: number;
  timeoutMs?: number;
}

/** A server gives at most this many records per question. */
const RECORDS = 200;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs at most `width` jobs at once and spaces out their starts. */
class Throttle {
  private active = 0;
  private nextStart = 0;
  private readonly queue: (() => void)[] = [];

  constructor(
    private readonly width: number,
    private readonly gapMs: number,
  ) {}

  /** Holds back every new request for a while. Used when a server says it is too busy. */
  pause(ms: number): void {
    this.nextStart = Math.max(this.nextStart, Date.now() + ms);
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.width) await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.active++;
    try {
      const now = Date.now();
      const start = Math.max(now, this.nextStart);
      this.nextStart = start + this.gapMs;
      if (start > now) await wait(start - now);
      return await job();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 404
    && /Could not obtain contract|Contract data not found/.test(String((error as { message?: unknown }).message));
}

const isBusy = (error: unknown) => /\b(429|503)\b|too many requests|rate limit/i.test(describe(error));

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : JSON.stringify(error);
}

export class RpcGateway implements Gateway {
  private readonly servers: { api: rpc.Server; throttle: Throttle; host: string }[];
  private readonly attempts: number;
  private readonly retryMs: number;
  private readonly timeoutMs: number;
  private turn = 0;

  constructor(network: NetworkConfig, options: GatewayOptions = {}) {
    const { perServer = 2, gapMs = 120, attempts = 5, retryMs = 500, timeoutMs = 25_000 } = options;
    if (network.rpcUrls.length === 0) throw new BlastError('BAD_INPUT', 'No RPC server was given.');
    this.attempts = attempts;
    this.retryMs = retryMs;
    this.timeoutMs = timeoutMs;
    this.servers = network.rpcUrls.map((url) => ({
      api: new rpc.Server(url, { allowHttp: /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url) }),
      throttle: new Throttle(perServer, gapMs),
      host: new URL(url).host,
    }));
  }

  get lanes(): number {
    return this.servers.length;
  }

  async ledgerRange() {
    // Servers keep slightly different windows. The overlap is safe to ask any of them.
    const healths = await Promise.all(this.servers.map((_, lane) => this.ask((s) => s.getHealth(), lane)));
    return {
      oldest: Math.max(...healths.map((h) => h.oldestLedger)),
      latest: Math.min(...healths.map((h) => h.latestLedger)),
    };
  }

  async events(contract: string, from: number, to: number, limit: number): Promise<ChainEvent[]> {
    const page = await this.ask((s) =>
      s.getEvents({ startLedger: from, endLedger: to, filters: [{ type: 'contract', contractIds: [contract] }], limit }),
    );
    return page.events.map((e) => ({ txHash: e.txHash, ledger: e.ledger }));
  }

  async rootCall(txHash: string): Promise<RootCall | null> {
    const tx = await this.ask((s) => s.getTransaction(txHash));
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) return null;
    return readRootCall(tx.envelopeXdr, txHash, tx.ledger);
  }

  async contract(id: string): Promise<ContractState | null> {
    try {
      const instance = await this.ask((s) => s.getContractInstance(id));
      const exe = instance.executable;
      if (exe.type === 'contractExecutableStellarAsset') {
        throw new BlastError('NOT_UPGRADEABLE', 'This is a built-in Stellar asset contract. Its code can not be replaced.');
      }
      if (exe.type === 'contractExecutableExternalRef') {
        throw new BlastError(
          'NOT_UPGRADEABLE',
          'This contract takes its code from another contract (a Protocol 28 fleet). Testing a fleet is not supported yet.',
        );
      }
      return {
        codeHash: toHex(exe.wasmHash.value),
        storage: (instance.storage ?? []).map((entry) => ({ key: entry.key, val: entry.val })),
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async code(hash: string): Promise<Uint8Array | null> {
    try {
      return await this.ask((s) => s.getContractWasmByHash(hash, 'hex'));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  simulate(tx: Transaction, lane: number) {
    return this.ask((s) => s.simulateTransaction(tx, undefined, 'record_allow_nonroot'), lane % this.lanes);
  }

  async entries(keys: xdr.LedgerKey[]) {
    const pages = Array.from({ length: Math.ceil(keys.length / RECORDS) }, (_, i) => keys.slice(i * RECORDS, (i + 1) * RECORDS));
    // A temporary record is gone when its time is over, although some servers still show it for a while.
    const alive = (now: number) => ({ key, liveUntilLedgerSeq: end = now }: rpc.Api.LedgerEntryResult) =>
      key.type !== 'contractData' || key.contractData.durability.name !== 'temporary' || end >= now;
    return (await Promise.all(pages.map((page) => this.ask((s) => s.getLedgerEntries(...page))))).flatMap(({ entries, latestLedger }) => entries.filter(alive(latestLedger)));
  }

  /** Asks one server, with retries. Without a fixed lane, each retry moves to the next server. */
  private async ask<T>(question: (server: rpc.Server) => Promise<T>, lane?: number): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      const server = this.servers[lane ?? this.turn++ % this.servers.length]!;
      try {
        return await server.throttle.run(() => this.withTimeout(question(server.api), server.host));
      } catch (error) {
        if (isMissing(error) || error instanceof BlastError) throw error;
        last = error;
        const delay = this.retryMs * 2 ** attempt * (0.75 + Math.random() / 2);
        // The pause also covers the other requests to this server, so they do not make things worse.
        if (isBusy(error)) server.throttle.pause(delay * 2);
        else if (attempt < this.attempts - 1) await wait(delay);
      }
    }
    throw new BlastError(
      'NETWORK',
      `Stellar's servers did not answer after ${this.attempts} tries (${describe(last)}).`,
      'Check your internet, wait a minute and try again, or pass your own server with --rpc.',
    );
  }

  private async withTimeout<T>(job: Promise<T>, host: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${host} took too long`)), this.timeoutMs);
    });
    try {
      return await Promise.race([job, limit]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Finds the contract call a transaction was made for. A Stellar transaction can hold only one. */
export function readRootCall(envelope: xdr.TransactionEnvelope, txHash: string, ledger: number): RootCall | null {
  const tx =
    envelope.type === 'envelopeTypeTx' ? envelope.v1.tx
    : envelope.type === 'envelopeTypeTxFeeBump' ? envelope.feeBump.tx.innerTx.v1.tx
    : null;
  const body = tx?.operations[0]?.body;
  if (!tx || body?.type !== 'invokeHostFunction') return null;
  const host = body.invokeHostFunctionOp.hostFunction;
  if (host.type !== 'hostFunctionTypeInvokeContract') return null;
  const { contractAddress, functionName, args } = host.invokeContract;
  if (contractAddress.type !== 'scAddressTypeContract') return null;
  const source = tx.sourceAccount;
  return {
    call: { contract: StrKey.encodeContract(contractAddress.contractId.value), fn: functionName.toString(), args: [...args] },
    txHash,
    ledger,
    account: source.type === 'keyTypeEd25519' ? StrKey.encodeEd25519PublicKey(source.ed25519.value) : null,
  };
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) throw new BlastError('BAD_INPUT', `"${hex}" is not a hexadecimal value.`);
  return Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
}
