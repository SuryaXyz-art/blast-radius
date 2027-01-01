import { rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { readRealAnswers, readRealRun, TESTNET, type RealResult, type Report, type RunResult, type TestResult } from '@blast-radius/engine';
import { compare, settled, unsent, withRealRun, type Proof } from '../src/index.js';
import recorded from './real-run.json' with { type: 'json' };

interface Saved { tx: string; status: string; ledger: number; returnValue: string | null; events: string[] }
/** A transaction as it was on the ledger of testnet. */
const landed = (it: Saved) => ({
  status: it.status, ledger: it.ledger, txHash: it.tx, diagnosticEventsXdr: it.events.map((e) => xdr.DiagnosticEvent.fromXdr(e, 'base64')),
  returnValue: it.returnValue ? xdr.ScVal.fromXdr(it.returnValue, 'base64') : undefined,
}) as unknown as rpc.Api.GetSuccessfulTransactionResponse;
const proof = (it: Saved): Proof => ({ tx: it.tx, run: readRealRun(landed(it)) });
const test = (more: Partial<TestResult> = {}) => ({ id: 't1', verdict: 'holds', reason: 'Works.', before: null, after: null, error: null, source: { kind: 'app' }, contract: 'C', fn: 'f', ...more }) as TestResult;

describe('real transactions from testnet', () => {
  it('show a loan that fails with the new code', () => {
    const { old, new: now } = recorded.pairs.borrow;
    const result = compare(test({ verdict: 'breaks' }), proof(old), proof(now));
    expect(result).toMatchObject({ verdict: 'breaks', old: { ok: true, answer: '400000000' }, new: { ok: false, error: { code: 'Contract #1' } } });
    expect(result.new.tx).toBe(now.tx);
  });
  it('show a renewal that says success but fails inside', () => {
    const { old, new: now } = recorded.pairs.renew;
    expect(now.status).toBe('SUCCESS');
    expect(compare(test(), proof(old), proof(now)).verdict).toBe('hidden-break');
  });
  it('answer several questions at once, each with its own verdict', () => {
    const [old, now] = [recorded.pairs.balance.old, recorded.pairs.balance.new].map((it) => readRealAnswers(landed(it), TESTNET.runners[0]!.id).map((run) => ({ tx: it.tx, run })));
    const verdicts = old!.map((before, i) => compare(test({ verdict: 'changed' }), before, now![i]!).verdict);
    expect(verdicts).toEqual(['changed', 'changed', 'changed', 'holds', 'holds', 'holds']);
  });
});

const run = (more: Partial<RunResult> = {}): RunResult => ({ ok: true, value: null, writes: false, ledger: 1, error: null, innerErrors: [], edges: [], limitHit: false, ...more });
const number = (n: number) => run({ value: xdr.ScVal.scvU32(n).toXdr('base64') });
const pair = (before: RunResult, after: RunResult, more?: Partial<TestResult>) => compare(test(more), { tx: 'a', run: before }, { tx: 'b', run: after });

describe('the ledger has the last word', () => {
  const broken = run({ ok: false, error: { contract: 'C', code: 'Contract #7' } });

  it('when it finds a break that the dry run missed', () => {
    const after = settled(test(), pair(run(), broken));
    expect(after).toMatchObject({ verdict: 'breaks', reason: 'Only the real run showed it: Contract #7.', error: { code: 'Contract #7' } });
  });
  it('but it never takes an alarm back', () => {
    const alarm = test({ verdict: 'breaks', reason: 'Fails.' });
    expect(settled(alarm, pair(run(), run()))).toMatchObject({ verdict: 'breaks', reason: 'Fails. The real run did not show it.' });
  });
  it('and it blames the copy, not the new code, when the old code fails on its copy too', () => {
    const result = pair(broken, broken);
    expect(result.verdict).toBe('cant-tell');
    expect(settled(test(), result)).toEqual(test({ reason: 'Works. On a copy, even the old code fails, so this comes from the first look.' }));
  });
  it('and an answer that depends on the time is no difference', () => {
    expect(pair(number(5), number(6), { before: '4' }).verdict).toBe('holds');
    expect(pair(number(5), number(6), { before: '5' }).verdict).toBe('changed');
  });
  it('so the whole report counts again', () => {
    const report = { contract: 'C', tests: [test(), test({ id: 't2' })], interface: { removed: [], added: [], changed: [] }, notes: ['Old.'] } as unknown as Report;
    const results: RealResult[] = [{ ...pair(run(), broken), id: 't2' }];
    const after = withRealRun(report, { startedAt: '', setup: [], copies: [], results });
    expect(after.outcome).toBe('breaks');
    expect(after.counts).toMatchObject({ holds: 1, breaks: 1 });
    expect(after.real?.results).toBe(results);
    expect(after.notes).toEqual(['Old.']);
  });
  it('and a call that could not be sent never passes', () => {
    const action = (id: string) => test({ id, writes: true });
    const question = (id: string) => test({ id, writes: false });
    const sent = (...ids: string[]): RealResult[] => ids.map((id) => ({ ...pair(run(), run()), id }));
    const report = (...tests: TestResult[]) => ({ contract: 'C', tests, interface: { removed: [], added: [], changed: [], canUpgradeAgain: true }, notes: [] }) as unknown as Report;
    const ids = (all: Report, results: RealResult[]) => unsent(all, results).map(({ id }) => id);

    const small = report(action('t1'), question('t2'), action('t3'));
    expect(ids(small, sent('t1', 't2', 't3'))).toEqual([]);
    expect(ids(small, sent('t1'))).toEqual(['t2', 't3']);
    const after = withRealRun(small, { startedAt: '', setup: [], copies: [], results: sent('t1') }, 2);
    expect(after).toMatchObject({ outcome: 'review', summary: 'Nothing breaks, but a person should look: 2 calls could not be sent for real.' });

    // One run sends 16 calls. Questions may be left out, but nothing that changes something.
    const many = (make: typeof action) => report(...Array.from({ length: 18 }, (_, i) => (i < 2 ? action : make)(`t${i + 1}`)));
    const first = sent(...Array.from({ length: 16 }, (_, i) => `t${i + 1}`));
    expect(ids(many(question), first)).toEqual([]);
    expect(ids(many(action), first)).toEqual(['t17', 't18']);
  });
  it('and the report says for how many calls a copy was no help', () => {
    const report = { contract: 'C', tests: [test(), test({ id: 't2' })], interface: { removed: [], added: [], changed: [], canUpgradeAgain: true }, notes: [] } as unknown as Report;
    const after = withRealRun(report, { startedAt: '', setup: [], copies: [], results: [pair(broken, broken), { ...pair(run(), run()), id: 't2' }] });
    expect(after.outcome).toBe('holds');
    expect(after.notes).toEqual([expect.stringMatching(/^1 of the 2 calls that were sent does not work on a copy/)]);
  });
});
