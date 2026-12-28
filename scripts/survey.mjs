// Looks for false alarms, and for alarms that stay silent, on real contracts from mainnet. Mainnet is only read. The
// contracts and their live data are copied to testnet, and there the upgrade and every call are sent for real.
// Takes about 20 minutes.
//   npm run build && node scripts/survey.mjs
// Every contract here was upgraded in December 2026. It gets three kinds of code: the one that it already runs, which must
// never raise an alarm, its previous one, which worked a few days ago, and one that is broken on purpose.
import { readFile, writeFile } from 'node:fs/promises';
import { crashTest, MAINNET, RpcGateway, TESTNET } from '../engine/dist/index.js';
import { Sender } from '../lock/dist/index.js';
import { realRun, repeatable } from '../rehearsal/dist/index.js';

const list = JSON.parse(await readFile(new URL('../examples/survey-contracts.json', import.meta.url), 'utf8'));
const [gateway, sender] = [new RpcGateway(MAINNET), new Sender(TESTNET)];
const rows = [];

async function survey(contract, run, newCode) {
  const start = Date.now();
  const row = { contract, run };
  rows.push(row);
  try {
    const look = await crashTest({ network: MAINNET, contract, newCode, gateway, limits: { transactions: 20 } });
    Object.assign(row, { outcome: look.outcome, summary: look.summary, ...look.counts, sent: 0 });
    if (repeatable(look).length > 0) {
      const { real, tests, outcome, summary, counts } = await realRun({ report: look, network: MAINNET, gateway, sender });
      const first = new Map(look.tests.map(({ id, verdict }) => [id, verdict]));
      const found = tests.filter(({ verdict }) => ['breaks', 'hidden-break', 'changed'].includes(verdict)).map(({ fn, verdict, reason }) => `${fn}: ${verdict}. ${reason}`);
      const tx = (step) => real.setup.find((one) => one.step === step)?.tx;
      Object.assign(row, {
        outcome, summary, ...counts, sent: real.results.length, agree: real.results.filter(({ id, verdict }) => first.get(id) === verdict).length,
        alarms: real.results.filter(({ verdict }) => ['breaks', 'hidden-break'].includes(verdict)).length,
        deaf: real.results.filter(({ verdict }) => verdict === 'cant-tell').length, copies: tx('copies'), upgrade: tx('upgrade'), ...(run === 'broken' ? {} : { found }),
      });
    }
  } catch (error) {
    Object.assign(row, { outcome: error.code ?? 'CRASH', summary: error.message });
  }
  row.seconds = Math.round((Date.now() - start) / 1000);
  console.log(`${contract.slice(0, 6)} ${run.padEnd(8)} ${String(row.seconds).padStart(3)}s ${row.outcome.padEnd(12)} ${row.sent ?? 0} sent, ${row.agree ?? 0} like the first look, ${row.deaf ?? 0} not possible on a copy. ${row.summary}`);
}

// Three contracts at a time, because public servers are shared with everybody.
const waiting = [...list];
await Promise.all([1, 2, 3].map(async () => {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const now = (await gateway.contract(next.contract))?.codeHash;
    for (const [run, code] of [['same', now], ['previous', next.previousCode], ['broken', 'sabotage']]) if (code) await survey(next.contract, run, code);
  }
}));

const total = (run, key) => rows.filter((r) => r.run === run).reduce((sum, r) => sum + (r[key] ?? 0), 0);
for (const run of ['same', 'previous', 'broken']) {
  const done = rows.filter((r) => r.run === run && r.sent > 0).length;
  console.log(`${run}: ${done} of ${list.length} contracts copied, ${total(run, 'sent')} calls sent to both copies, ${total(run, 'alarms')} alarms, `
    + `${total(run, 'changed')} different answers, ${total(run, 'agree')} like the first look, ${total(run, 'deaf')} not possible on a copy`);
}
rows.sort((a, b) => a.contract.localeCompare(b.contract));
await writeFile(new URL('../examples/survey-result.json', import.meta.url), `${JSON.stringify({ date: new Date().toISOString(), rows }, null, 1)}\n`);
