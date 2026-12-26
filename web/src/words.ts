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

/** What people call the two versions of the example vault. */
export const CODE_NAME = { vaultBad: 'the tidy-up', vaultGood: 'the new feature' } as const;
export type CodeName = keyof typeof CODE_NAME;

/** What was tested, in the words of the page. */
export interface Tested {
  /** For example "the tidy-up" or "the new code". */
  code: string;
  /** "the vault" or "this contract". */
  place: string;
  /** True for code that is broken on purpose. Then a break is the right answer. */
  sabotage: boolean;
}

const GONE = 'WasmVm MissingValue';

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
    if (t.verdict === 'holds') return 'Works the same.';
    return (this.town && this.inTown(t, this.town)) ?? t.reason;
  }

  /** Every sentence depends on the error that really happened, so it is never a guess. */
  private inTown(t: TestResult, town: Town): string | null {
    const failed = (contract: string, code: string) => t.error?.contract === contract && t.error.code === code;
    if (t.verdict === 'changed' && t.contract === town.vault) {
      if (t.fn === 'balance') return `Was ${xlm(t.before!)}. The new code says ${xlm(t.after!)}.`;
      if (t.fn === 'deposit') return `The old savings are not counted. ${xlm(t.after!)} instead of ${xlm(t.before!)}.`;
    }
    if (t.verdict === 'hidden-break' && t.contract === town.club) return 'The Club says "OK", but the payment inside fails.';
    if (t.verdict !== 'breaks') return null;
    if (failed(town.vault, GONE)) {
      if (t.contract === town.shop) return 'The payment fails. The vault can no longer pay.';
      if (t.contract === town.lender) return 'The Lender gets no answer from the vault and says no.';
      return 'The vault can no longer do this.';
    }
    if (t.contract === town.shop && failed(town.vault, 'Contract #1')) return 'The payment fails. The vault says there is not enough money.';
    if (t.contract === town.lender && failed(town.lender, 'Contract #1')) return 'The Lender sees no savings any more and says no.';
    return null;
  }
}

/** Names the code, so that "breaks" can't be mistaken for a problem of this page. */
export function headline({ outcome }: Pick<Report, 'outcome'>, { code, place, sabotage }: Tested): string {
  const name = `${code[0]!.toUpperCase()}${code.slice(1)}`;
  if (outcome === 'breaks') return sabotage ? 'The alarm works.' : `${name} breaks ${place}.`;
  if (outcome === 'holds') return `${name} holds.`;
  if (outcome === 'review') return 'A person should look.';
  return 'No verdict.';
}

/** The summary, and what a break means for the real contract: nothing yet. */
export function details({ outcome, summary, network, notes }: Pick<Report, 'outcome' | 'summary' | 'network' | 'notes'>, { place, sabotage }: Tested): string {
  const aboutMainnet = (note: string) => note.startsWith('Simulated on public data');
  return [
    summary,
    outcome === 'breaks' && sabotage && `This code is broken on purpose, so the list shows what depends on ${place}.`,
    outcome === 'breaks' && !sabotage && network !== 'mainnet' && `Nothing happened to ${place}. This was only a simulation.`,
    ...notes.filter((note) => !aboutMainnet(note) || network === 'mainnet'),
  ].filter(Boolean).join(' ');
}
