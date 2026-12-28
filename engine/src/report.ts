import { hash, scValToNative, xdr } from '@stellar/stellar-sdk';
import { toHex } from './gateway.js';
import { tally, worst } from './judge.js';
import { callKey } from './tests-from.js';
import { BlastError } from './errors.js';
import type { AppResult, Call, InterfaceDiff, Outcome, PlannedCall, Report, TestCase, TestResult, Verdict } from './types.js';

/** Short text for people. The exact value stays in the transaction it came from. */
export function showValue(value: xdr.ScVal): string {
  let text: string;
  try {
    const native: unknown = scValToNative(value);
    text = typeof native === 'string' || typeof native === 'bigint' ? native.toString()
      : JSON.stringify(native, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v)) ?? 'void';
  } catch {
    text = value.type;
  }
  return text.length > 64 ? `${text.slice(0, 61)}…` : text;
}

/** Same calls, same fingerprint, whatever order they ran in. */
export function hashTests(tests: TestCase[]): string {
  const list = [...new Set(tests.map((t) => callKey(t.call)))].sort().join('\n');
  return toHex(hash(new TextEncoder().encode(list)));
}

/** A call as text, to save it or to send it to somebody. */
export const saved = ({ contract, fn, args }: Call): Omit<PlannedCall, 'source'> => ({ contract, fn, args: args.map((a) => a.toXdr('base64')) });

export const toPlan = (tests: TestCase[]): PlannedCall[] => tests.map(({ call, source }) => ({ ...saved(call), source }));

/** The way back from text to a call. */
export function loaded({ contract, fn, args }: Omit<PlannedCall, 'source'>): Call {
  try {
    return { contract, fn, args: args.map((a) => xdr.ScVal.fromXdr(a, 'base64')) };
  } catch {
    throw new BlastError('BAD_INPUT', 'This test plan is damaged.', 'Take the plan from the first report again.');
  }
}

export const fromPlan = (plan: PlannedCall[]): TestCase[] => plan.map((item) => ({ id: '', call: loaded(item), source: item.source }));

/** Fingerprint of a plan, the same one that a proposal carries. */
export const hashPlan = (plan: PlannedCall[]): string => hashTests(fromPlan(plan));

/** Fingerprint of a whole report. It goes on the network, so nobody can swap the report later. */
export const hashReport = (report: Report): string => toHex(hash(new TextEncoder().encode(JSON.stringify(report))));

export function groupApps(tests: TestResult[], target: string): AppResult[] {
  const apps = new Map<string, { direct: boolean; verdicts: Verdict[] }>();
  for (const test of tests) {
    const involved = new Set(test.via);
    if (test.contract !== target) involved.add(test.contract);
    for (const id of involved) {
      const app = apps.get(id) ?? { direct: false, verdicts: [] };
      app.direct ||= test.via.includes(id);
      app.verdicts.push(test.verdict);
      apps.set(id, app);
    }
  }
  return [...apps].map(([contract, { direct, verdicts }]) => ({
    contract, direct, verdict: worst(verdicts), tests: verdicts.length, counts: tally(verdicts),
  }));
}

/** `onlyReads`: no real or custom call could be tested. Reading `admin()` proves nothing about anybody's money. */
export function decide(counts: Record<Verdict, number>, diff: InterfaceDiff, onlyReads: boolean): Outcome {
  if (counts.breaks + counts['hidden-break'] > 0) return 'breaks';
  if (counts.holds + counts.changed === 0) return 'no-verdict';
  if (onlyReads || counts.changed > 0 || diff.removed.length > 0 || diff.changed.length > 0 || !diff.canUpgradeAgain) return 'review';
  return 'holds';
}

/** Counts everything again, after the verdict of some tests has changed. */
export function conclude(report: Report, tests: TestResult[]): Report {
  const counts = tally(tests.map((t) => t.verdict));
  const apps = groupApps(tests, report.contract);
  const useful = tests.filter((t) => t.verdict !== 'cant-tell');
  const onlyReads = useful.length > 0 && useful.every((t) => t.source.kind === 'read');
  const outcome = decide(counts, report.interface, onlyReads);
  return { ...report, tests, counts, apps, outcome, summary: summarise(outcome, counts, apps, report.interface, onlyReads) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summarise(outcome: Outcome, counts: Record<Verdict, number>, apps: AppResult[], diff: InterfaceDiff, onlyReads: boolean): string {
  const testable = counts.holds + counts.changed + counts.breaks + counts['hidden-break'];
  if (outcome === 'no-verdict') return 'No verdict. None of the calls we found can be tested on today\'s data.';
  if (outcome === 'breaks') {
    const broken = counts.breaks + counts['hidden-break'];
    const hurt = apps.filter((a) => a.verdict === 'breaks' || a.verdict === 'hidden-break').length;
    return `${broken} of ${plural(testable, 'call')} ${broken === 1 ? 'breaks' : 'break'}. ${
      hurt === 0 ? 'No other app is affected.' : `${plural(hurt, 'other app is', 'other apps are')} affected.`}${
      counts.changed > 0 ? ` ${plural(counts.changed, 'more call gives', 'more calls give')} a different answer.` : ''}`;
  }
  if (outcome === 'review') {
    const facts = [
      onlyReads && 'only read questions could be tested',
      counts.changed > 0 && `${plural(counts.changed, 'call gives', 'calls give')} a different answer`,
      diff.removed.length > 0 && `${plural(diff.removed.length, 'function is', 'functions are')} gone`,
      diff.changed.length > 0 && `${plural(diff.changed.length, 'function has', 'functions have')} a new shape`,
      !diff.canUpgradeAgain && 'the new code can never be upgraded again',
    ].filter((f) => f !== false);
    return `Nothing breaks, but a person should look: ${facts.join(', ')}.`;
  }
  return `All ${plural(testable, 'testable call')} still ${testable === 1 ? 'works' : 'work'}.`;
}
