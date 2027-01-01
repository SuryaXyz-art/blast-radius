import { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { crashTest, type CrashTestOptions } from '../src/crash-test.js';
import { hashPlan } from '../src/report.js';
import { account, addr, codeWith, FakeChain, hashOf, id, NETWORK, RUNNER, SPARE, TARGET, type Script } from './fake-chain.js';

const V1 = codeWith({
  upgrade: [['Hash']], withdraw: [['Address', 'I128'], 'I128'], balance: [['Address'], 'I128'], total: [[], 'I128'], claim: [['Address'], 'I128'],
});
const GOOD = codeWith({
  upgrade: [['Hash']], withdraw: [['Address', 'I128'], 'I128'], balance: [['Address'], 'I128'], total: [[], 'I128'], claim: [['Address'], 'I128'], version: [[], 'U32'],
});
const BAD = codeWith({ withdraw: [['Address', 'I128'], 'I128'], balance: [['Address', 'U32'], 'I128'], total: [[], 'I128'] });

const SHOP = id(2);
const QUIET = id(3);
const USER = account(5);
const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: n }));
const known = (code: string) => code === hashOf(V1) || code === hashOf(GOOD);

/** v2-bad saves balances under a new name: withdrawals fail and balances read zero. */
const vault: Script = (code, call) => {
  const inner = [{ from: SHOP, to: TARGET, fn: 'withdraw' }];
  const lost = { contract: TARGET, code: 11 };
  if (call.contract === SHOP) return known(code) ? { value: i128(1n), inner, saves: true } : { error: lost, inner };
  if (call.contract === QUIET) {
    const quiet = [{ from: QUIET, to: TARGET, fn: 'withdraw' }];
    return known(code) ? { value: i128(1n), inner: quiet, saves: true } : { value: i128(1n), inner: quiet, swallowed: [lost] };
  }
  if (call.fn === 'claim') return { value: i128(1n), saves: true };
  if (code === hashOf(BAD)) return call.fn === 'withdraw' ? { error: lost } : { value: i128(0n) };
  return known(code) ? { value: i128(100n), saves: call.fn === 'withdraw' } : { error: lost };
};

function setup(script: Script = vault) {
  const chain = new FakeChain(V1, script);
  chain.record({ contract: TARGET, fn: 'withdraw', args: [addr(USER), i128(5n)] });
  chain.record({ contract: SHOP, fn: 'pay', args: [addr(USER)] });
  chain.record({ contract: QUIET, fn: 'renew', args: [addr(USER)] });
  const test = (newCode: string, more: Partial<CrashTestOptions> = {}) =>
    crashTest({ network: NETWORK, contract: TARGET, newCode, gateway: chain, now: () => new Date(0), ...more });
  return { chain, test };
}

describe('crashTest', () => {
  it('raises no alarm when the same code is swapped in', async () => {
    const { test } = setup();
    const report = await test(hashOf(V1));
    expect(report.outcome).toBe('holds');
    expect(report.counts.holds).toBe(report.tests.length);
    expect(report.apps.map((a) => a.verdict)).toEqual(['holds', 'holds']);
  });

  it('passes good code that only adds a function', async () => {
    const { chain, test } = setup();
    const report = await test(chain.upload(GOOD));
    expect(report.outcome).toBe('holds');
    expect(report.interface).toMatchObject({ added: ['version'], removed: [], changed: [], canUpgradeAgain: true });
  });

  it('shows broken users, broken apps, hidden breaks and lost balances', async () => {
    const { chain, test } = setup();
    const report = await test(chain.upload(BAD));
    const verdict = (contract: string, fn: string) => report.tests.find((t) => t.contract === contract && t.fn === fn)?.verdict;
    expect(report.outcome).toBe('breaks');
    expect(verdict(TARGET, 'withdraw')).toBe('breaks');
    expect(verdict(SHOP, 'pay')).toBe('breaks');
    expect(verdict(QUIET, 'renew')).toBe('hidden-break');
    expect(verdict(TARGET, 'balance')).toBe('changed');
    expect(report.summary).toBe('3 of 7 calls break. 2 other apps are affected. 4 more calls give a different answer.');
    expect(report.apps).toContainEqual(expect.objectContaining({ contract: SHOP, direct: true, verdict: 'breaks' }));
  });

  it('warns when the new code drops functions or can never be upgraded again', async () => {
    const { chain, test } = setup();
    const { interface: diff } = await test(chain.upload(BAD));
    expect(diff.removed).toEqual(['upgrade', 'claim']);
    expect(diff.changed).toEqual([{ name: 'balance', before: '(Address) -> I128', after: '(Address, U32) -> I128' }]);
    expect(diff.canUpgradeAgain).toBe(false);
  });

  it('catches everything in sabotage mode', async () => {
    const { test } = setup();
    const report = await test('sabotage');
    expect(report.counts.breaks + report.counts['hidden-break']).toBe(report.tests.length);
  });

  it('does not use a function that saves data as a read question', async () => {
    const { test } = setup();
    expect((await test(hashOf(V1))).tests.some((t) => t.fn === 'claim')).toBe(false);
  });

  it('says "no verdict" instead of "pass" when nothing works today', async () => {
    const { test } = setup(() => ({ error: { contract: TARGET, code: 1 } }));
    const report = await test(hashOf(V1));
    expect(report.outcome).toBe('no-verdict');
    expect(report.summary).toContain('No verdict');
  });

  it('gives no verdict on a call that stops working by itself', async () => {
    const { test } = setup((code, call, run) =>
      call.contract === SHOP && run > 1 ? { error: { contract: SHOP, code: 9 } } : vault(code, call, run));
    const report = await test(hashOf(V1));
    expect(report.tests.find((t) => t.contract === SHOP)?.verdict).toBe('cant-tell');
  });

  it('keeps testing when the contract refuses its own code or broken code', async () => {
    const { chain, test } = setup();
    chain.refuses.set(hashOf(V1), 3).set(hashOf(chain.runnerCode), 4);
    const report = await test(chain.upload(GOOD));
    expect(report.control).toBe('plain');
    expect(report.outcome).toBe('holds');
    expect(report.notes).toHaveLength(2);
  });

  it('runs the team\'s own tests, and steps that follow the upgrade', async () => {
    const { chain, test } = setup();
    const extra = { contract: TARGET, function: 'withdraw', args: { arg0: USER, arg1: 7n } };
    const report = await test(chain.upload(GOOD), { custom: [{ ...extra, label: 'small withdrawal' }], after: [extra] });
    expect(report.tests).toContainEqual(expect.objectContaining({ source: { kind: 'custom', label: 'small withdrawal' }, verdict: 'holds' }));
    const withStep = chain.simulated.filter((calls) => calls.length === 3);
    expect(withStep.length).toBe(report.tests.length);
  });

  it('does not pass code because of a plain question, whoever asks it', async () => {
    const { chain, test } = setup();
    chain.history = [];
    const question = { contract: TARGET, function: 'total', label: 'our own test' };
    for (const code of [hashOf(V1), chain.upload(GOOD)]) {
      const report = await test(code, { custom: [question], limits: { reads: 0 } });
      expect(report.tests).toMatchObject([{ verdict: 'holds', writes: false, source: { kind: 'custom' } }]);
      expect(report.outcome).toBe('review');
      // A witness who gets this plan decides the same, also when somebody has changed the label.
      const plan = report.plan.map((item) => ({ ...item, source: { kind: 'real' as const, txHash: 'x', ledger: 1 } }));
      expect((await test(code, { plan })).outcome).toBe('review');
    }
  });

  it('does not pass it either when a call to another contract is added', async () => {
    const { chain, test } = setup((code, call) => (call.contract === id(9) ? { value: i128(1n), saves: true } : vault(code, call, 1)));
    chain.history = [];
    const custom = [{ contract: TARGET, function: 'total' }];
    const { plan } = await test(hashOf(V1), { custom, limits: { reads: 0 } });
    const report = await test(hashOf(V1), { plan: [...plan, { ...plan[0]!, contract: id(9), fn: 'pay' }] });
    expect(report.tests.map(({ verdict }) => verdict).sort()).toEqual(['holds', 'not-affected']);
    expect(report.outcome).toBe('review');
  });

  it('passes the same question together with a call that changes something', async () => {
    const { chain, test } = setup();
    chain.history = [];
    const report = await test(chain.upload(GOOD), { limits: { reads: 0 }, custom: [
      { contract: TARGET, function: 'total' }, { contract: TARGET, function: 'withdraw', args: { arg0: USER, arg1: 7n } }] });
    expect(report.tests.map(({ writes }) => writes).sort()).toEqual([false, true]);
    expect(report.outcome).toBe('holds');
  });

  it('tests calls that go through our own runner with the other one, because a contract can not re-enter itself', async () => {
    const { chain, test } = setup(() => ({ value: i128(1n) }));
    chain.history = [];
    chain.record({ contract: RUNNER, fn: 'exec', args: [] });
    const two = { ...NETWORK, runners: [...NETWORK.runners, { id: SPARE, layout: 'router-v0' as const }] };
    await test(hashOf(V1), { network: two, limits: { reads: 0 } });
    const wrapped = chain.simulated.flatMap((calls, i) => (calls.at(-1)?.contract === RUNNER ? [chain.through[i]] : []));
    expect(wrapped.length).toBeGreaterThan(0);
    expect(new Set(wrapped)).toEqual(new Set([SPARE]));
  });

  it('says what a changed answer was before', async () => {
    const { chain, test } = setup();
    const lost = (await test(chain.upload(BAD))).tests.find((t) => t.fn === 'balance');
    expect(lost).toMatchObject({ verdict: 'changed', before: '100', after: '0', reason: 'Still works, but answers 0 instead of 100.' });
  });

  it('never passes code on read questions alone', async () => {
    const { chain, test } = setup();
    chain.history = [];
    const report = await test(chain.upload(GOOD));
    expect(report.counts.holds).toBeGreaterThan(0);
    expect(report.outcome).toBe('review');
    expect(report.summary).toContain('only read questions could be tested');
  });

  it('lets a second witness repeat exactly the same tests', async () => {
    const { chain, test } = setup();
    const first = await test(chain.upload(GOOD));
    chain.record({ contract: TARGET, fn: 'withdraw', args: [addr(USER), i128(9n)] });
    const second = await test(hashOf(GOOD), { plan: first.plan });
    expect(second.testsHash).toBe(first.testsHash);
    expect(hashPlan(first.plan)).toBe(first.testsHash);
    expect((await test(hashOf(GOOD))).testsHash).not.toBe(first.testsHash);
    await expect(test(hashOf(GOOD), { plan: [{ ...first.plan[0]!, args: ['rubbish'] }] })).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });

  it('gives the same tests the same fingerprint, whatever the new code is', async () => {
    const a = await setup().test(hashOf(V1));
    const b = await setup().test('sabotage');
    expect(a.testsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.testsHash).toBe(b.testsHash);
  });

  it('finds who may upgrade from the contract storage', async () => {
    const code = codeWith({ upgrade: [['Hash', 'Address']], total: [[], 'I128'] });
    const chain = new FakeChain(code, () => ({ value: i128(1n) }));
    const args = () => chain.simulated.find((c) => c[0]?.fn === 'upgrade')?.[0]?.args[1];
    const run = () => crashTest({ network: NETWORK, contract: TARGET, newCode: hashOf(code), gateway: chain });
    await expect(run()).rejects.toMatchObject({ code: 'SWAP_REFUSED', hint: expect.stringContaining('--operator') });
    chain.storage = [{ key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Admin')]), val: addr(USER) }];
    await run();
    expect(args()).toEqual(addr(USER));
  });
});

describe('problems a person can fix', () => {
  const cases: [string, string, (s: ReturnType<typeof setup>) => Promise<unknown>][] = [
    ['a wrong address', 'BAD_INPUT', () => crashTest({ network: NETWORK, contract: 'CABC', newCode: 'sabotage', gateway: setup().chain })],
    ['a wrong hash', 'BAD_INPUT', (s) => s.test('abc')],
    ['an address with no contract', 'NOT_FOUND', (s) => s.test('sabotage', { contract: id(77) })],
    ['code that is not uploaded', 'NOT_UPLOADED', (s) => s.test('ab'.repeat(32))],
    ['no multi-call contract', 'NO_RUNNER', (s) => s.test('sabotage', { network: { ...NETWORK, runners: [] } })],
    ['an unknown upgrade function', 'NOT_UPGRADEABLE', (s) => s.test('sabotage', { upgradeFn: 'nope' })],
    ['an upgrade the contract refuses', 'SWAP_REFUSED', (s) => { s.chain.refuses.set(s.chain.upload(GOOD), 42); return s.test(hashOf(GOOD)); }],
    ['a test with a missing value', 'BAD_INPUT', (s) => s.test(hashOf(V1), { custom: [{ contract: TARGET, function: 'withdraw' }] })],
    ['a test for an unknown function', 'BAD_INPUT', (s) => s.test(hashOf(V1), { custom: [{ contract: TARGET, function: 'fly' }] })],
  ];
  it.each(cases)('explains %s', async (_, code, run) => {
    await expect(run(setup())).rejects.toMatchObject({ name: 'BlastError', code });
  });
  it('uses the runner address in the report', async () => expect((await setup().test('sabotage')).runner).toBe(RUNNER));
});
