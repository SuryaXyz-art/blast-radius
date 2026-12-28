import { rpc, StrKey, type xdr } from '@stellar/stellar-sdk';
import type { CallEdge, RunResult, TraceError } from './types.js';

type Simulation = rpc.Api.SimulateTransactionResponse;

/** Turns "scecMissingValue" into "MissingValue". */
const trim = (name: string) => name.replace(/^sce[c]?/, '').replace(/^\w/, (c) => c.toUpperCase());

export function describeScError(error: xdr.ScError): string {
  if (error.type === 'sceContract') return `Contract #${error.contractCode}`;
  return `${trim(error.type)} ${trim(error.code.name)}`;
}

function contractOf(event: xdr.ContractEvent): string | null {
  return event.contractId ? StrKey.encodeContract(event.contractId.value) : null;
}

/** Reads who called whom, and every error raised on the way. */
export function readTrace(events: xdr.DiagnosticEvent[], runner: string): { edges: CallEdge[]; errors: TraceError[] } {
  const edges: CallEdge[] = [];
  const errors: TraceError[] = [];
  for (const { event } of events) {
    if (event.body.type !== 'v0') continue;
    const [head, second, third] = event.body.v0.topics;
    if (head?.type !== 'scvSymbol') continue;
    const source = contractOf(event);
    const kind = head.sym.toString();
    // Contracts can publish events with any name. Only the host's own trace is trusted.
    if (event.type.name !== 'diagnostic') continue;
    if (kind === 'fn_call' && second?.type === 'scvBytes' && third?.type === 'scvSymbol') {
      const to = StrKey.encodeContract(second.bytes.value);
      if (to !== runner || source !== null) {
        edges.push({ from: source === runner ? null : source, to, fn: third.sym.toString() });
      }
    } else if (kind === 'error' && second?.type === 'scvError' && source !== runner) {
      errors.push({ contract: source, code: describeScError(second.error) });
    }
  }
  // Keep only the tested call: everything from the last call the runner made itself.
  return { edges: edges.slice(Math.max(0, edges.findLastIndex((e) => e.from === null))), errors };
}

const dataOf = (entry: xdr.LedgerEntry | null) => (entry ? entry.data.toXdr('base64') : null);

/** True when the call saved something. A longer lifetime alone does not count. */
function savesData(simulation: rpc.Api.SimulateTransactionSuccessResponse): boolean {
  return (simulation.stateChanges ?? []).some(
    ({ key, before, after }) => key.type !== 'ttl' && dataOf(before) !== dataOf(after),
  );
}

/** Converts a raw simulation into the few facts a verdict needs. */
export function readRun(simulation: Simulation, runner: string): RunResult {
  const { edges, errors } = readTrace(simulation.events, runner);
  if ('error' in simulation) {
    const text = simulation.error;
    const fallback = /Error\((\w+), (?:#(\d+)|(\w+))\)/.exec(text);
    const code = fallback ? `${fallback[1]} ${fallback[2] ? `#${fallback[2]}` : fallback[3]}` : text.split('\n')[0]!.slice(0, 120);
    return {
      ok: false,
      ledger: simulation.latestLedger,
      value: null,
      error: errors[0] ?? { contract: null, code },
      edges,
      innerErrors: errors,
      writes: false,
      limitHit: /Error\(Budget, ExceededLimit\)|exceeds? (?:the )?(?:network|ledger|tx).*limit/i.test(text),
    };
  }
  const returned = simulation.result?.retval;
  const value = returned?.type === 'scvVec' ? returned.vec?.at(-1) : returned;
  return {
    ok: true,
    ledger: simulation.latestLedger,
    value: value ? value.toXdr('base64') : null,
    error: null,
    edges,
    innerErrors: errors,
    writes: savesData(simulation),
    limitHit: false,
  };
}

type Landed = rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse;

/** The same facts about a transaction that is on the ledger. Nothing here is simulated. */
export function readRealRun(tx: Landed): RunResult {
  const { edges, errors } = readTrace(tx.diagnosticEventsXdr ?? [], '');
  const ok = tx.status === rpc.Api.GetTransactionStatus.SUCCESS;
  return {
    ok, ledger: tx.ledger, edges, innerErrors: errors, writes: true,
    value: ok && tx.returnValue ? tx.returnValue.toXdr('base64') : null,
    error: ok ? null : errors[0] ?? { contract: null, code: 'the network gave no reason' },
    limitHit: errors.some(({ code }) => code === 'Budget ExceededLimit'),
  };
}

/** One transaction in which `runner` asked several questions. Each one has its own answer and its own errors. */
export function readRealAnswers(tx: Landed, runner: string): RunResult[] {
  const parts: xdr.DiagnosticEvent[][] = [];
  for (const event of tx.diagnosticEventsXdr ?? []) {
    const { type, contractId, body } = event.event;
    const head = body.type === 'v0' ? body.v0.topics[0] : undefined;
    const asks = type.name === 'diagnostic' && head?.type === 'scvSymbol' && head.sym.toString() === 'fn_call'
      && contractId && StrKey.encodeContract(contractId.value) === runner;
    if (asks) parts.push([]);
    parts.at(-1)?.push(event);
  }
  const values = tx.status === rpc.Api.GetTransactionStatus.SUCCESS && tx.returnValue?.type === 'scvVec' ? tx.returnValue.vec ?? [] : [];
  return parts.map((events, i) => {
    const { edges, errors } = readTrace(events, runner);
    const value = values[i];
    const ok = value !== undefined && value.type !== 'scvError';
    return {
      ok, ledger: tx.ledger, edges, innerErrors: errors, writes: false, limitHit: false,
      value: ok ? value.toXdr('base64') : null,
      error: ok ? null : errors[0] ?? { contract: null, code: 'the network gave no reason' },
    };
  });
}
