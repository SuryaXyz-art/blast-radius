import { crashTest, type Limits, type Progress } from './crash-test.js';
import { RpcGateway } from './gateway.js';
import { MAINNET } from './networks.js';
import type { Report } from './types.js';

/** Answers from one real run, saved so that it can run again without the internet. */
export interface Recording {
  recordedAt: string;
  contract: string;
  newCode: string;
  limits: Limits;
  report: Report;
  /** Keyed by method and parameters. A question asked twice has two answers, in order. */
  answers: Record<string, ({ result: unknown } | { error: unknown })[]>;
}

/** Runs the full crash test again on a recorded mainnet run, offline and without pauses. */
export function replay(recording: Recording, onProgress?: (progress: Progress) => void): Promise<Report> {
  const { contract, newCode, limits, recordedAt } = recording;
  const network = { ...MAINNET, rpcUrls: [MAINNET.rpcUrls[0]!] };
  const gateway = new RpcGateway(network, { perServer: 32, gapMs: 0, attempts: 1 });
  return withRecording(recording, () =>
    crashTest({ network, contract, newCode, limits, gateway, now: () => new Date(recordedAt), ...(onProgress ? { onProgress } : {}) }));
}

/**
 * Runs `job` with recorded answers in place of the network. The engine still does all of its own work.
 * A question that was never recorded fails: it is never sent to the internet.
 */
export async function withRecording<T>(recording: Recording, job: () => Promise<T>): Promise<T> {
  const asked = new Map<string, number>();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body);
    const { id, method, params } = JSON.parse(body) as { id: unknown; method: string; params?: unknown };
    const key = JSON.stringify([method, params ?? null]);
    const list = recording.answers[key];
    if (!list?.length) throw new Error(`This question is not in the recording: ${method}`);
    const turn = asked.get(key) ?? 0;
    asked.set(key, turn + 1);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...list[Math.min(turn, list.length - 1)] }), {
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    return await job();
  } finally {
    globalThis.fetch = realFetch;
  }
}
