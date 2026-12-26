import { describe, expect, it } from 'vitest';
import { judge, type Evidence } from '../src/judge.js';
import type { RunResult, TraceError } from '../src/types.js';

const pass = (value = 'A', innerErrors: TraceError[] = []): RunResult => ({
  ok: true, ledger: 1, value, error: null, edges: [], innerErrors, writes: false, limitHit: false,
});
const fail = (code = 'Contract #1', limitHit = false): RunResult => ({
  ok: false, ledger: 1, value: null, error: { contract: null, code }, edges: [], innerErrors: [], writes: false, limitHit,
});
const inside: TraceError = { contract: 'CAAA', code: 'Contract #7' };
const given = (part: Partial<Evidence>) =>
  judge({ control: pass(), candidate: pass(), sabotage: fail(), recheck: pass(), touchesTarget: true, ...part }).verdict;

describe('judge', () => {
  it('holds only when the same call passes and broken code is caught', () => expect(given({})).toBe('holds'));
  it('breaks when only the new code fails', () => expect(given({ candidate: fail() })).toBe('breaks'));

  it('never accuses the new code of a failure that exists today', () =>
    expect(given({ control: fail(), candidate: fail() })).toBe('cant-tell'));
  it('gives no verdict when the network moved during the test', () =>
    expect(given({ candidate: fail(), recheck: fail() })).toBe('cant-tell'));
  it('does not blame the code for a network limit', () =>
    expect(given({ candidate: fail('Budget ExceededLimit', true) })).toBe('cant-tell'));

  it('finds a failure hidden behind a success', () =>
    expect(given({ candidate: pass('A', [inside]) })).toBe('hidden-break'));
  it('accepts inner errors that healthy code has too', () =>
    expect(given({ control: pass('A', [inside]), candidate: pass('A', [inside]), recheck: pass('A', [inside]) })).toBe('holds'));
  it('notices when a known inner error happens more often', () =>
    expect(given({ control: pass('A', [inside]), candidate: pass('A', [inside, inside]), recheck: pass('A', [inside]) })).toBe('hidden-break'));

  it('reports a different answer', () => expect(given({ candidate: pass('B') })).toBe('changed'));
  it('ignores answers that change by themselves', () =>
    expect(given({ candidate: pass('B'), recheck: pass('C') })).toBe('holds'));

  it('does not praise a test that broken code also passes', () => expect(given({ sabotage: pass() })).toBe('not-affected'));
  it('accepts a hidden error or a different answer as proof that the alarm works', () => {
    expect(given({ sabotage: pass('A', [inside]) })).toBe('holds');
    expect(given({ sabotage: pass('B') })).toBe('holds');
  });
  it('follows the call when the contract refuses broken code', () => {
    expect(given({ sabotage: null, touchesTarget: true })).toBe('holds');
    expect(given({ sabotage: null, touchesTarget: false })).toBe('not-affected');
  });
});
