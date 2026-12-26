// Records every answer of one small, real, read-only run, so tests and demos can replay it offline.
// Usage: node scripts/record-example.mjs <contract> <code hash | sabotage> <output.json.gz>
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { crashTest, MAINNET } from '../engine/dist/index.js';

const [contract, newCode, file] = process.argv.slice(2);
if (!file) throw new Error('Usage: record-example.mjs <contract> <code hash | sabotage> <output.json.gz>');

const answers = {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const response = await realFetch(input, init);
  const text = await response.clone().text();
  if (response.ok) {
    const { method, params } = JSON.parse(input instanceof Request ? await input.clone().text() : init.body);
    const { result, error } = JSON.parse(text);
    (answers[JSON.stringify([method, params ?? null])] ??= []).push(error ? { error } : { result });
  }
  return response;
};

const limits = { transactions: 24, groups: 6, perGroup: 1, triesPerGroup: 2, reads: 6 };
// One server, so that the recording holds one consistent view of the network.
const network = { ...MAINNET, rpcUrls: [MAINNET.rpcUrls[0]] };
const report = await crashTest({ network, contract, newCode, limits });
const recording = { recordedAt: report.createdAt, contract, newCode, limits, report, answers };
const packed = gzipSync(JSON.stringify(recording), { level: 9 });
writeFileSync(file, packed);
console.log(`${report.summary}\n${Object.keys(answers).length} questions, ${(packed.length / 1024).toFixed(0)} KB saved to ${file}`);
