// Looks for false alarms on real contracts. Read-only, about ten minutes.
//   npm run build && node scripts/survey.mjs
// Every contract here was upgraded in December 2026. We test it with the code it already runs, which must
// never raise an alarm, and with its previous code, which worked a few days ago.
import { readFile, writeFile } from 'node:fs/promises';
import { crashTest, MAINNET, RpcGateway } from '../engine/dist/index.js';

const list = JSON.parse(await readFile(new URL('../examples/survey-contracts.json', import.meta.url), 'utf8'));
const gateway = new RpcGateway(MAINNET);
const rows = [];
// One after the other: public servers are shared with everybody.
for (const { contract, previousCode } of list) {
  for (const run of ['same', 'previous']) {
    const newCode = run === 'same' ? (await gateway.contract(contract))?.codeHash : previousCode;
    if (!newCode) continue;
    const start = Date.now();
    try {
      const r = await crashTest({ network: MAINNET, contract, newCode, gateway, limits: { transactions: 40 } });
      rows.push({ contract, run, outcome: r.outcome, summary: r.summary, ...r.counts, seconds: Math.round((Date.now() - start) / 1000) });
    } catch (error) {
      rows.push({ contract, run, outcome: error.code ?? 'CRASH', summary: error.message, seconds: Math.round((Date.now() - start) / 1000) });
    }
    const { outcome, summary, seconds } = rows.at(-1);
    console.log(`${contract.slice(0, 6)} ${run.padEnd(8)} ${String(seconds).padStart(3)}s ${outcome.padEnd(12)} ${summary}`);
  }
}
const total = (run, key) => rows.filter((r) => r.run === run).reduce((sum, r) => sum + (r[key] ?? 0), 0);
for (const run of ['same', 'previous']) {
  const alarms = total(run, 'breaks') + total(run, 'hidden-break');
  console.log(`${run}: ${alarms + total(run, 'holds') + total(run, 'changed')} testable calls, ${alarms} alarms, ${total(run, 'changed')} different answers, ${total(run, 'cant-tell')} can't tell`);
}
await writeFile(new URL('../examples/survey-result.json', import.meta.url), `${JSON.stringify({ date: new Date().toISOString(), rows }, null, 1)}\n`);
