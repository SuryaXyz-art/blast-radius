import { expect, it } from 'vitest';
import { discoverCalls } from '../src/discover.js';
import type { Gateway } from '../src/gateway.js';

const LATEST = 100_000;
/** A network where the contract was used at these ledgers. */
function network(ledgers: number[]): Gateway {
  return {
    ledgerRange: async () => ({ oldest: 1, latest: LATEST }),
    events: async (_: string, from: number, to: number, limit: number) =>
      ledgers.filter((l) => l >= from && l < to).slice(0, limit).map((ledger) => ({ ledger, txHash: String(ledger) })),
    rootCall: async (txHash: string) => ({ txHash, ledger: Number(txHash), account: null, call: { contract: 'C', fn: 'f', args: [] } }),
  } as unknown as Gateway;
}
const found = async (ledgers: number[], max: number) => (await discoverCalls(network(ledgers), 'C', max)).calls.map((c) => c.ledger);

it('sees the newest ledger', async () => expect(await found([LATEST], 10)).toEqual([LATEST]));

it('gives the places of quiet days to a busy one', async () => {
  const busy = Array.from({ length: 20 }, (_, i) => LATEST - 40 + i);
  expect(await found(busy, 20)).toHaveLength(20);
});

it('takes calls from every day before it takes more from one', async () => {
  const old = 20_000;
  const busy = Array.from({ length: 20 }, (_, i) => LATEST - 40 + i);
  expect(await found([old, ...busy], 5)).toContain(old);
});
