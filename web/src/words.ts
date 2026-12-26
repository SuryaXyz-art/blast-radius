import type { Report, TestResult, Verdict } from '@blast-radius/engine';
import type { Town } from '@blast-radius/lock';
import { short } from './dom.js';

export const VERDICT: Record<Verdict, { word: string; sign: string }> = {
  holds: { word: 'Works', sign: '✓' },
  breaks: { word: 'Breaks', sign: '✕' },
  'hidden-break': { word: 'Hidden break', sign: '!' },
  changed: { word: 'Different', sign: '≠' },
  'cant-tell': { word: "Can't tell", sign: '?' },
  'not-affected': { word: 'Not affected', sign: '–' },
};

const xlm = (amount: string | undefined) => (amount && /^\d+$/.test(amount) ? `${Math.round(Number(amount) / 1e5) / 100} XLM` : 'nothing');

/** Names for the example town. People get theirs from what they did: Alice shops, Bob is in the club, Carla borrows. */
export class Names {
  private readonly names = new Map<string, string>();

  constructor(private readonly town: Town | null, tests: Pick<TestResult, 'contract' | 'fn' | 'args'>[] = []) {
    if (!town) return;
    for (const [key, id] of Object.entries(town)) this.names.set(id, `${key[0]!.toUpperCase()}${key.slice(1)}`);
    const people: Record<string, string> = { buy: 'Alice', renew: 'Bob', borrow: 'Carla' };
    for (const t of tests) if (people[t.fn] && t.args[0]) this.names.set(t.args[0], people[t.fn]!);
  }

  of(id: string): string {
    return this.names.get(id) ?? short(id);
  }

  /** What the call does, in everyday words. */
  action(t: TestResult): string {
    const [a, b] = t.args;
    if (this.town) {
      const who = a ? this.of(a) : '';
      if (t.contract === this.town.shop && t.fn === 'buy') return `${who} buys something in the Shop for ${xlm(b)}`;
      if (t.contract === this.town.club && t.fn === 'renew') return `${who} pays the Club ${xlm(b)} for a membership`;
      if (t.contract === this.town.lender && t.fn === 'borrow') return `${who} borrows ${xlm(b)} from the Lender`;
      if (t.contract === this.town.vault) {
        if (t.fn === 'deposit') return `${who} puts ${xlm(b)} in the vault`;
        if (t.fn === 'balance') return `How much does ${who} have in the vault?`;
        if (t.fn === 'total') return 'How much is in the vault in total?';
        if (t.fn === 'admin') return 'Who controls the vault?';
        if (t.fn === 'token') return 'Which token does the vault hold?';
      }
    }
    return `${short(t.contract)}.${t.fn}(${t.args.map(short).join(', ')})`;
  }

  /** What went wrong, in everyday words. */
  outcome(t: TestResult): string {
    const money = this.town && t.contract === this.town.vault && (t.fn === 'balance' || t.fn === 'deposit');
    if (t.verdict === 'changed' && money) {
      return t.fn === 'balance' ? `Was ${xlm(t.before!)}. The new code says ${xlm(t.after!)}.` : `The old savings are not counted. ${xlm(t.after!)} instead of ${xlm(t.before!)}.`;
    }
    if (this.town && t.verdict === 'hidden-break' && t.contract === this.town.club) return 'The Club says "OK", but the payment inside fails.';
    if (this.town && t.verdict === 'breaks' && t.contract === this.town.shop) return 'The payment fails. The vault says there is not enough money.';
    if (this.town && t.verdict === 'breaks' && t.contract === this.town.lender) return 'The Lender sees no savings any more and says no.';
    if (t.verdict === 'holds') return 'Works the same.';
    return t.reason;
  }
}

export function headline(report: Report): string {
  if (report.outcome === 'holds') return 'It holds.';
  if (report.outcome === 'breaks') return 'It breaks.';
  if (report.outcome === 'review') return 'A person should look.';
  return 'No verdict.';
}
