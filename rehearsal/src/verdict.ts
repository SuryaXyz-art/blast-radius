import { xdr } from '@stellar/stellar-sdk';
import {
  conclude, judge, showValue, worst, type RealCall, type RealResult, type RealRun, type Report, type RunResult, type TestResult,
} from '@blast-radius/engine';
import { readdress, type Moves } from './readdress.js';

/** A transaction that is on the ledger, and what it did. */
export interface Proof {
  tx: string;
  run: RunResult;
}

/** What happened at a copy, told with the addresses of the originals. */
export function asOriginal(run: RunResult, back: Moves): RunResult {
  const named = <T extends { contract: string | null }>(error: T): T => ({ ...error, contract: error.contract && (back.get(error.contract) ?? error.contract) });
  return {
    ...run,
    error: run.error && named(run.error),
    innerErrors: run.innerErrors.map(named),
    value: run.value && readdress(xdr.ScVal.fromXdr(run.value, 'base64'), back).toXdr('base64'),
  };
}

const shown = ({ tx, run: { ok, value, error } }: Proof): RealCall =>
  ({ tx, ok, answer: value && showValue(xdr.ScVal.fromXdr(value, 'base64')), error });

/** The verdict of the ledger, with the same rules as in the dry run. */
export function compare(test: TestResult, old: Proof, now: Proof): RealResult {
  const { verdict } = judge({ control: old.run, candidate: now.run, sabotage: null, recheck: old.run, touchesTarget: true });
  const result: RealResult = { id: test.id, old: shown(old), new: shown(now), verdict };
  // Some answers depend on the time. Then the old code does not repeat its answer either, and a difference means nothing.
  const depends = test.before !== null && result.old.answer !== test.before;
  return verdict === 'changed' && test.verdict === 'holds' && depends ? { ...result, verdict: 'holds' } : result;
}

/** The dry run and the ledger should agree. If they don't, the worse one counts, and the reason says so. */
export function settled(test: TestResult, result: RealResult | undefined): TestResult {
  if (!result || result.verdict === test.verdict) return test;
  // Then the copy is to blame, not the new code. Testnet has another date, for example.
  if (result.verdict === 'cant-tell') return { ...test, reason: `${test.reason} On a copy, even the old code fails, so this comes from the first look.` };
  const verdict = worst([test.verdict, result.verdict]);
  if (verdict === test.verdict) return { ...test, reason: `${test.reason} The real run did not show it.` };
  const { old, new: now } = result;
  const reason = now.error ? `Only the real run showed it: ${now.error.code}.` : `Only the real run showed it: ${now.answer} instead of ${old.answer}.`;
  return { ...test, verdict, reason, error: now.error };
}

/** The report of the dry run, corrected by what really happened. `unsent` calls have only their dry run, so they never pass. */
export function withRealRun(report: Report, real: RealRun, unsent = 0): Report {
  const found = new Map(real.results.map((result) => [result.id, result]));
  const deaf = real.results.filter(({ verdict }) => verdict === 'cant-tell').length;
  const { notes, ...rest } = conclude(report, report.tests.map((test) => settled(test, found.get(test.id))), unsent);
  const about = `${deaf} of the ${real.results.length} calls that were sent ${deaf === 1 ? 'does' : 'do'} not work on a copy, not even with the old code. There, only the first look counts.`;
  return { ...rest, notes: deaf > 0 ? [about, ...notes] : notes, real };
}
