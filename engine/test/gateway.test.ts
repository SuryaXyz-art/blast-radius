import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcGateway } from '../src/gateway.js';
import type { NetworkConfig } from '../src/networks.js';

const network = (...rpcUrls: string[]): NetworkConfig => ({ name: 'test', passphrase: 'x', rpcUrls, runners: [] });
const health = { status: 'healthy', latestLedger: 100, latestLedgerCloseTime: '0', oldestLedger: 1, oldestLedgerCloseTime: '0', ledgerRetentionWindow: 99 };
const fast = { retryMs: 1, gapMs: 0 };

/** Answers each request with `reply(host, number of the request)`. */
function serve(reply: (host: string, n: number) => Response | Promise<Response>) {
  const hosts: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    void init;
    hosts.push(url.host);
    return reply(url.host, hosts.length);
  });
  return hosts;
}
const ok = (result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { headers: { 'content-type': 'application/json' } });
const events = { events: [], cursor: '', latestLedger: 1, oldestLedger: 1, latestLedgerCloseTime: '0', oldestLedgerCloseTime: '0' };

afterEach(() => vi.unstubAllGlobals());

describe('RpcGateway', () => {
  it('waits and tries again when a server is too busy', async () => {
    const hosts = serve((_, n) => (n < 3 ? new Response('slow down', { status: 429 }) : ok(health)));
    await expect(new RpcGateway(network('https://a.test'), fast).ledgerRange()).resolves.toEqual({ oldest: 1, latest: 100 });
    expect(hosts).toHaveLength(3);
  });

  it('moves to the next server when one is down', async () => {
    const hosts = serve((host) => (host === 'a.test' ? new Response('', { status: 500 }) : ok(events)));
    await new RpcGateway(network('https://a.test', 'https://b.test'), fast).events('CA', 1, 2, 5);
    expect(hosts).toEqual(['a.test', 'b.test']);
  });

  it('gives up with advice, not with a stack trace', async () => {
    serve(() => new Response('', { status: 503 }));
    await expect(new RpcGateway(network('https://a.test'), { ...fast, attempts: 2 }).ledgerRange())
      .rejects.toMatchObject({ code: 'NETWORK', hint: expect.stringContaining('--rpc') });
  });

  it('does not wait for ever', async () => {
    serve(() => new Promise<Response>(() => {}));
    await expect(new RpcGateway(network('https://a.test'), { ...fast, attempts: 1, timeoutMs: 20 }).ledgerRange())
      .rejects.toThrow('took too long');
  });

  it('never has more requests open than allowed', async () => {
    let open = 0;
    let most = 0;
    serve(async () => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return ok(events);
    });
    const gateway = new RpcGateway(network('https://a.test'), { ...fast, perServer: 2 });
    await Promise.all(Array.from({ length: 12 }, () => gateway.events('CA', 1, 2, 5)));
    expect(most).toBe(2);
  });

  it('uses only the range that every server still has', async () => {
    serve((host) => ok(host === 'a.test' ? health : { ...health, oldestLedger: 40, latestLedger: 90 }));
    await expect(new RpcGateway(network('https://a.test', 'https://b.test'), fast).ledgerRange()).resolves.toEqual({ oldest: 40, latest: 90 });
  });
});
