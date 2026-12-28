import type { RunResult, TraceError, Verdict } from './types.js';
import { explain, type ErrorNames } from './words.js';

export interface Evidence {
  /** The code that is live now. */
  control: RunResult;
  /** The new code. */
  candidate: RunResult;
  /** Code that is broken on purpose. Null when the contract refuses to load it. */
  sabotage: RunResult | null;
  /** The live code again, after the others. Shows if the network moved in the meantime. */
  recheck: RunResult;
  /** True when the trace shows this call reaching the tested contract. */
  touchesTarget: boolean;
}

export interface Judgement {
  verdict: Verdict;
  reason: string;
  error: TraceError | null;
}

const tag = (e: TraceError) => `${e.contract ?? '?'}|${e.code}`;

/** Errors that appear more often in `run` than in any of the healthy runs. */
export function newErrors(run: RunResult, healthy: RunResult[]): TraceError[] {
  const allowed = new Map<string, number>();
  for (const base of healthy) {
    const seen = new Map<string, number>();
    for (const e of base.innerErrors) seen.set(tag(e), (seen.get(tag(e)) ?? 0) + 1);
    for (const [key, count] of seen) allowed.set(key, Math.max(allowed.get(key) ?? 0, count));
  }
  return run.innerErrors.filter((e) => {
    const left = allowed.get(tag(e)) ?? 0;
    allowed.set(tag(e), left - 1);
    return left <= 0;
  });
}

/** True when the two healthy runs agree with each other but not with `run`. */
function answersDifferently(run: RunResult, { control, recheck }: Evidence): boolean {
  return control.value === recheck.value && run.value !== control.value;
}

/**
 * Decides one test. The order matters: a test may only accuse the new code after the live code
 * has passed twice, and may only praise it after broken code was caught.
 */
export function judge(evidence: Evidence, names?: ErrorNames): Judgement {
  const { control, candidate, sabotage, recheck, touchesTarget } = evidence;

  if (!control.ok) {
    return { verdict: 'cant-tell', reason: `Already fails on today's code: ${explain(control.error, names)}.`, error: control.error };
  }
  if (!recheck.ok) {
    return { verdict: 'cant-tell', reason: 'The network changed during the test, so the runs can not be compared.', error: recheck.error };
  }
  if (!candidate.ok) {
    if (candidate.limitHit) {
      return { verdict: 'cant-tell', reason: 'The upgrade and this call are too big for one transaction.', error: candidate.error };
    }
    return { verdict: 'breaks', reason: `Works today, fails with the new code: ${explain(candidate.error, names)}.`, error: candidate.error };
  }

  const hidden = newErrors(candidate, [control, recheck]);
  if (hidden[0]) {
    return { verdict: 'hidden-break', reason: `Says success, but fails inside: ${explain(hidden[0], names)}.`, error: hidden[0] };
  }
  if (answersDifferently(candidate, evidence)) {
    return { verdict: 'changed', reason: 'Still works, but gives a different answer.', error: null };
  }

  const alarmWorks = sabotage === null
    ? touchesTarget
    : !sabotage.ok || newErrors(sabotage, [control, recheck]).length > 0 || answersDifferently(sabotage, evidence);
  if (!alarmWorks) {
    return { verdict: 'not-affected', reason: 'Even broken code changes nothing here, so this call does not depend on the contract.', error: null };
  }
  return {
    verdict: 'holds',
    reason: sabotage ? 'Works the same with the new code, and broken code was caught.' : 'Works the same with the new code.',
    error: null,
  };
}

/** Worst first. Used to sum up an app or a whole report. */
export const SEVERITY: readonly Verdict[] = ['breaks', 'hidden-break', 'changed', 'holds', 'cant-tell', 'not-affected'];

export function worst(verdicts: Iterable<Verdict>): Verdict {
  const seen = new Set(verdicts);
  return SEVERITY.find((v) => seen.has(v)) ?? 'cant-tell';
}

export function tally(verdicts: Iterable<Verdict>): Record<Verdict, number> {
  const counts: Record<Verdict, number> = {
    holds: 0, breaks: 0, 'hidden-break': 0, changed: 0, 'cant-tell': 0, 'not-affected': 0,
  };
  for (const v of verdicts) counts[v]++;
  return counts;
}
