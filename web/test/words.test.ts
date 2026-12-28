import type { RealRun, TestResult } from '@blast-radius/engine';
import type { Town } from '@blast-radius/lock';
import { describe, expect, it } from 'vitest';
import { details, headline, Names, type Tested } from '../src/words.js';

const town = { gate: 'G', vault: 'V', shop: 'S', club: 'C', lender: 'L' } as unknown as Town;
const names = new Names(town);
const call = (contract: string, fn: string, error: [contract: string, code: string] | null, more: Partial<TestResult> = {}): TestResult => ({
  id: '1', contract, fn, args: [], source: { kind: 'read' } as unknown as TestResult['source'], verdict: 'breaks', reason: 'the exact reason',
  before: null, after: null, reached: [], via: [], error: error && { contract: error[0], code: error[1] }, ledger: 1, ...more,
});
const tidyUp: Tested = { code: 'the tidy-up', place: 'the vault', sabotage: false };
const broken: Tested = { code: 'the broken code', place: 'the vault', sabotage: true };

const real: RealRun = { startedAt: '', setup: [], copies: [], results: [] };

describe('the words of a result', () => {
  it('say which code breaks, so that nobody thinks the page is broken', () => {
    expect(headline({ outcome: 'breaks' }, tidyUp)).toBe('The tidy-up breaks the vault.');
    expect(headline({ outcome: 'holds' }, { ...tidyUp, code: 'the new feature' })).toBe('The new feature holds.');
    expect(headline({ outcome: 'review' }, tidyUp)).toBe('A person should look.');
    expect(headline({ outcome: 'no-verdict' }, broken)).toBe('No verdict.');
  });

  it('call it a good sign when code that is broken on purpose breaks', () => {
    expect(headline({ outcome: 'breaks' }, broken)).toBe('The alarm works.');
    expect(details({ outcome: 'breaks', summary: '11 of 11 calls break.', notes: [], real }, broken))
      .toBe('11 of 11 calls break. This code is broken on purpose, so the list shows what depends on the vault. This really happened on Stellar testnet, to copies. The vault itself was not touched.');
  });

  it('never call a first look a real run', () => {
    const report = { outcome: 'breaks' as const, summary: '3 of 11 calls break.', notes: ['Tested on public data.'] };
    expect(details({ ...report, real }, { ...tidyUp, place: 'this contract' }))
      .toBe('3 of 11 calls break. This really happened on Stellar testnet, to copies. This contract itself was not touched. Tested on public data.');
    expect(details(report, tidyUp)).toBe('3 of 11 calls break. This was only a first look. Nothing was sent. Tested on public data.');
  });

  it('give the reason that really happened, not the usual one', () => {
    const gone = 'WasmVm MissingValue';
    expect(names.outcome(call('S', 'buy', ['V', 'Contract #1']))).toContain('not enough money');
    expect(names.outcome(call('S', 'buy', ['V', gone]))).toBe('The payment fails. The vault can no longer pay.');
    expect(names.outcome(call('L', 'borrow', ['L', 'Contract #1']))).toContain('sees no savings');
    expect(names.outcome(call('L', 'borrow', ['V', gone]))).toBe('The Lender gets no answer from the vault and says no.');
    expect(names.outcome(call('V', 'balance', ['V', gone]))).toBe('The vault can no longer do this.');
  });

  it('fall back to the exact reason when the error is a new one', () => {
    expect(names.outcome(call('S', 'buy', ['V', 'Storage MissingValue']))).toBe('the exact reason');
    expect(names.outcome(call('L', 'borrow', null))).toBe('the exact reason');
    expect(new Names(null).outcome(call('S', 'buy', ['V', 'Contract #1']))).toBe('the exact reason');
  });

  it('show balances as money', () => {
    const changed = call('V', 'balance', null, { verdict: 'changed', before: '950000000', after: '0' });
    expect(names.outcome(changed)).toBe('Was 95 XLM. The new code says 0 XLM.');
  });
});
