import type { Gateway, RootCall } from './gateway.js';

/** Servers look through at most about 10,000 ledgers per question. */
const WINDOW = 9_900;

export interface Discovery {
  calls: RootCall[];
  fromLedger: number;
  toLedger: number;
  transactions: number;
}

/** Finds real transactions that touched a contract, spread over all the days the servers still remember. */
export async function discoverCalls(gateway: Gateway, contract: string, maxTransactions: number): Promise<Discovery> {
  const { oldest, latest } = await gateway.ledgerRange();
  // Stay clear of the oldest ledgers: the servers are deleting them.
  const from = Math.min(oldest + 300, latest);
  // The end of a range is not included, so this asks for everything up to the newest ledger.
  const to = latest + 1;

  const starts: number[] = [];
  for (let end = to; end > from; end -= WINDOW) starts.push(Math.max(from, end - WINDOW));

  const perWindow = Math.max(30, Math.ceil((maxTransactions * 10) / Math.max(1, starts.length)));
  const pages = await Promise.all(
    starts.map((start) => gateway.events(contract, start, Math.min(start + WINDOW, to), perWindow)),
  );

  // One from each day in turn, newest first. Quiet days leave their places to busy ones.
  const days = pages.map((page) => [...new Set(page.map((e) => e.txHash))].reverse());
  const hashes = new Set<string>();
  for (let i = 0; hashes.size < maxTransactions && days.some((d) => i < d.length); i++) {
    for (const day of days) if (day[i] && hashes.size < maxTransactions) hashes.add(day[i]!);
  }

  const picked = [...hashes];
  const found = await Promise.all(picked.map((hash) => gateway.rootCall(hash)));
  const calls = found.filter((c) => c !== null).sort((a, b) => b.ledger - a.ledger);
  return { calls, fromLedger: from, toLedger: latest, transactions: picked.length };
}
