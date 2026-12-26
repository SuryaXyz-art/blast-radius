import { xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { readRun, readTrace } from '../src/trace.js';
import { callEvent, errorEvent, id, RUNNER, TARGET } from './fake-chain.js';

const APP = id(2);

describe('readTrace', () => {
  it('keeps only the tested call and what happens inside it', () => {
    const { edges } = readTrace([
      callEvent(null, RUNNER, 'exec'), callEvent(RUNNER, TARGET, 'upgrade'), callEvent(RUNNER, APP, 'pay'), callEvent(APP, TARGET, 'withdraw'),
    ], RUNNER);
    expect(edges).toEqual([{ from: null, to: APP, fn: 'pay' }, { from: APP, to: TARGET, fn: 'withdraw' }]);
  });

  it('ignores look-alike events that a contract publishes itself', () => {
    const own = xdr.ContractEventType.contract;
    const { edges, errors } = readTrace([
      callEvent(RUNNER, APP, 'pay'), callEvent(APP, TARGET, 'withdraw', own), errorEvent(APP, 1, own),
    ], RUNNER);
    expect(edges).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('leaves out the errors that the runner only passes on', () => {
    expect(readTrace([errorEvent(TARGET, 7), errorEvent(RUNNER, 7)], RUNNER).errors).toEqual([{ contract: TARGET, code: 'Contract #7' }]);
  });
});

describe('readRun', () => {
  const failed = (error: string, events: xdr.DiagnosticEvent[] = []) =>
    readRun({ id: '1', latestLedger: 5, events, _parsed: true, error }, RUNNER);
  it('blames the contract where the failure started', () =>
    expect(failed('HostError: Error(Contract, #7)', [errorEvent(TARGET, 7), errorEvent(APP, 9)]).error).toEqual({ contract: TARGET, code: 'Contract #7' }));
  it('still names the error when there is no trace', () => {
    expect(failed('HostError: Error(Contract, #7)').error?.code).toBe('Contract #7');
    expect(failed('HostError: Error(Storage, MissingValue)').error?.code).toBe('Storage MissingValue');
  });
  it('recognises a network limit', () => {
    expect(failed('HostError: Error(Budget, ExceededLimit)').limitHit).toBe(true);
    expect(failed('HostError: Error(Contract, #7)').limitHit).toBe(false);
  });
});
