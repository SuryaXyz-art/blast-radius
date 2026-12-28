import type { RealCall, Report, TestResult, Verdict } from '@blast-radius/engine';

const codes = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33, magenta: 35, grey: 90 } as const;
type Style = keyof typeof codes;
export type Paint = (style: Style, text: string) => string;

export const painter = (on: boolean): Paint => (style, text) => (on ? `\x1b[${codes[style]}m${text}\x1b[0m` : text);

/** A sign and a word each time, so colour is never the only clue. */
const LOOK: Record<Verdict, { sign: string; word: string; style: Style }> = {
  breaks: { sign: 'X', word: 'BREAKS', style: 'red' },
  'hidden-break': { sign: '!', word: 'HIDDEN BREAK', style: 'magenta' },
  changed: { sign: '~', word: 'CHANGED', style: 'yellow' },
  holds: { sign: '+', word: 'HOLDS', style: 'green' },
  'cant-tell': { sign: '?', word: "CAN'T TELL", style: 'grey' },
  'not-affected': { sign: '-', word: 'NOT AFFECTED', style: 'grey' },
};

const ORDER: Verdict[] = ['breaks', 'hidden-break', 'changed', 'holds', 'not-affected', 'cant-tell'];

export const short = (id: string) => `${id.slice(0, 6)}…${id.slice(-4)}`;

function origin(test: TestResult): string {
  if (test.source.kind === 'real') return `real transaction ${test.source.txHash.slice(0, 8)}`;
  return test.source.kind === 'read' ? 'read question' : `your test "${test.source.label}"`;
}

const onStellar = (tx: string) => `https://stellar.expert/explorer/testnet/tx/${tx}`;
const did = ({ ok, answer, error }: RealCall, hidden: boolean) =>
  (hidden ? 'said success, but failed inside' : !ok ? `failed: ${error?.code}` : answer === null || answer === 'null' ? 'worked' : `answered ${answer}`);

export function printReport(report: Report, paint: Paint, showAll: boolean): string {
  const lines: string[] = [];
  const say = (text = '') => lines.push(text);
  const tone: Style = report.outcome === 'breaks' ? 'red' : report.outcome === 'holds' ? 'green' : 'yellow';

  say();
  say(paint('bold', paint(tone, report.summary)));
  say();
  say(`  Contract   ${report.contract} (${report.network})`);
  say(`  Code now   ${report.currentCode}`);
  say(`  New code   ${report.newCode}`);

  const real = new Map(report.real?.results.map((result) => [result.id, result]));
  if (report.real) {
    say();
    say(paint('bold', 'On Stellar testnet'));
    const words = { people: 'accounts that play the people', code: 'the code', copies: 'copies of every contract, twice', upgrade: 'the new code in one copy of each pair' };
    for (const { step, tx } of report.real.setup) say(`  ${words[step].padEnd(37)}  ${paint('dim', onStellar(tx))}`);
  }

  if (report.apps.length > 0) {
    say();
    say(paint('bold', 'Other apps'));
    for (const verdict of ORDER) {
      for (const app of report.apps.filter((a) => a.verdict === verdict)) {
        const look = LOOK[verdict];
        say(`  ${paint(look.style, `${look.sign} ${look.word.padEnd(12)}`)}  ${short(app.contract)}  ${paint('dim', `${app.tests} ${app.tests === 1 ? 'test' : 'tests'}${app.direct ? ', calls this contract itself' : ''}`)}`);
      }
    }
  }

  say();
  say(paint('bold', 'Tests'));
  for (const verdict of ORDER) {
    const group = report.tests.filter((t) => t.verdict === verdict);
    if (group.length === 0) continue;
    const look = LOOK[verdict];
    say(`  ${paint(look.style, `${look.sign} ${look.word}`)} ${paint('dim', String(group.length))}`);
    const quiet = verdict === 'cant-tell' || verdict === 'holds' || verdict === 'not-affected';
    for (const test of quiet && !showAll ? group.slice(0, 3) : group) {
      say(`      ${test.contract === report.contract ? '' : `${short(test.contract)}.`}${test.fn}(${test.args.map((a) => (a.length > 24 ? `${a.slice(0, 21)}…` : a)).join(', ')})  ${paint('dim', origin(test))}`);
      if (verdict !== 'holds' && verdict !== 'not-affected') say(`        ${paint('dim', test.reason)}`);
      const both = real.get(test.id);
      if (both && (!quiet || showAll)) for (const side of ['old', 'new'] as const) say(`        ${paint('dim', `${side} code ${did(both[side], side === 'new' && both.verdict === 'hidden-break')}  ${onStellar(both[side].tx)}`)}`);
    }
    if (quiet && !showAll && group.length > 3) say(paint('dim', `      and ${group.length - 3} more. Add --all to see them.`));
  }

  const { removed, changed, added, canUpgradeAgain } = report.interface;
  if (removed.length + changed.length + added.length > 0 || !canUpgradeAgain) {
    say();
    say(paint('bold', 'Functions'));
    if (removed.length > 0) say(`  gone     ${removed.join(', ')}`);
    for (const c of changed) say(`  changed  ${c.name}: ${c.before}  =>  ${c.after}`);
    if (added.length > 0) say(`  new      ${added.join(', ')}`);
    if (!canUpgradeAgain) say(`  ${paint('red', 'The new code has no upgrade function. You could never change it again.')}`);
  }

  const total = report.coverage.reached.length + report.coverage.notReached.length;
  say();
  const calls = report.scanned.toLedger === 0 ? 'the calls of the test plan' : `calls from ${report.scanned.transactions} recent transactions`;
  say(paint('dim', `Tested ${report.coverage.reached.length} of ${total} functions, with ${calls}.`));
  say(paint('dim', report.real ? `${report.real.results.length} calls were sent to real copies on testnet. The contract itself was not touched.` : 'This was only a look. Nothing was sent.'));
  say(paint('dim', 'A pass covers only the calls listed here. It does not prove that the code is safe.'));
  for (const note of report.notes) say(paint('dim', `Note: ${note}`));
  say();
  return lines.join('\n');
}
