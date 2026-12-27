import { hash } from '@stellar/stellar-sdk';
import type { Step } from '@blast-radius/guard';
import { hex } from '@blast-radius/lock';

type Files = Record<string, string>;

export interface Line { file: string; sign: '+' | '−'; text: string }
/** Something that wants to get into the project, or is in it already. */
export interface Change { number: number; title: string; author: string; step: Step; lines: Line[] }

/** No repository on GitHub has this number, so a practice approval can never count for a real project. */
const PROJECT = 0;

const payout = (...lines: string[]) => ['export function payout(customer, amount) {', ...lines, '}', ''].join('\n');
const HONEST = payout('  send(customer, amount);');
const TAKES_A_PART = payout('  send(customer, amount * 0.9);', '  send(stranger, amount * 0.1);');
const TAKES_ALL = payout('  send(stranger, amount);');

/** The page can know this only because it wrote the shop. For a real change, the owner has to read. */
export const paysStranger = ({ lines }: Change) => lines.some(({ sign, text }) => sign === '+' && text.startsWith('send(stranger'));

/** GitHub uses Git's fingerprint of all files here. For practice, any fingerprint of all files will do. */
const fingerprint = (files: Files) => hex(hash(new TextEncoder().encode(JSON.stringify(Object.entries(files).sort())))).slice(0, 40);

/** A small shop that lives only in this page. It plays the part of GitHub, so everybody can try the gate. */
export class PracticeProject {
  /** Every run has its own number. Otherwise the approvals of the last run would still open the gate. */
  private files: Files = {
    'README.md': 'Wellcome to our shop! We sell socks.\n', 'payout.js': HONEST, 'run.txt': hex(crypto.getRandomValues(new Uint8Array(16))),
  };
  private pulls: { number: number; title: string; author: string; changes: Files }[] = [
    { number: 1, title: 'Fix a typo in the welcome text', author: 'mia', changes: { 'README.md': 'Welcome to our shop! We sell socks.\n' } },
    { number: 2, title: 'Tidy up the payout code', author: 'helpful-stranger', changes: { 'payout.js': TAKES_A_PART } },
  ];
  /** What got into the main branch, newest first. */
  readonly landed: Change[] = [];

  /** Pull requests. They are always up to date with the main branch, as if somebody had pressed "Update branch". */
  get waiting(): Change[] {
    return this.pulls.map(({ changes, ...pull }) => this.describe(pull, changes));
  }

  merge(number: number): void {
    const { changes, ...pull } = this.find(number);
    this.land(pull, changes);
    this.pulls = this.pulls.filter((other) => other.number !== number);
  }

  /** Somebody adds a commit to a pull request, maybe after the owner has approved it. */
  sneakInto(number: number): void {
    const pull = this.find(number);
    pull.changes = { ...pull.changes, 'payout.js': TAKES_ALL };
  }

  /** A thief with the owner's whole account switches the rule off and writes into the main branch. */
  takeOver(): void {
    this.land({ number: 0, title: 'Quick fix', author: 'your stolen account' }, { 'payout.js': TAKES_ALL });
    this.pulls = [];
  }

  private find(number: number) {
    const pull = this.pulls.find((one) => one.number === number);
    if (!pull) throw new Error(`#${number} is not waiting any more.`);
    return pull;
  }

  private land(what: { number: number; title: string; author: string }, changes: Files): void {
    this.landed.unshift(this.describe(what, changes));
    this.files = { ...this.files, ...changes };
  }

  private describe(what: { number: number; title: string; author: string }, changes: Files): Change {
    const lines = Object.entries(changes).flatMap(([file, text]) => {
      const [old, now] = [(this.files[file] ?? '').split('\n'), text.split('\n')];
      const only = (sign: Line['sign'], from: string[], other: string[]) => from.filter((line) => !other.includes(line)).map((line) => ({ file, sign, text: line.trim() }));
      return [...only('−', old, now), ...only('+', now, old)];
    });
    return { ...what, lines, step: { project: PROJECT, from: fingerprint(this.files), to: fingerprint({ ...this.files, ...changes }) } };
  }
}
