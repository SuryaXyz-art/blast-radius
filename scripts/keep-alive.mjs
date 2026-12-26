// Testnet puts contracts away when nobody uses them for a week. This keeps ours, and every contract that the
// README links to, for as long as the network allows.
//   npm run build && node scripts/keep-alive.mjs
import { readFile } from 'node:fs/promises';
import { Contract, Keypair, Operation, rpc, SorobanDataBuilder, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { DEPLOYED, Sender } from '../lock/dist/index.js';

const root = new URL('../', import.meta.url);
const signer = Keypair.fromSecret((await readFile(new URL('.keys/deployer.txt', root), 'utf8')).trim());
const { town } = JSON.parse(await readFile(new URL('web/src/demo-town.json', root), 'utf8'));
const { api } = new Sender(TESTNET);
const DAY = 17_280;

const code = (hash) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));
const readme = await readFile(new URL('README.md', root), 'utf8');
const linked = [...readme.matchAll(/testnet\/contract\/(C[A-Z2-7]{55})/g)].map((match) => match[1]);
const instances = [...new Set([DEPLOYED.runner, DEPLOYED.practice, ...Object.values(town), ...linked])];
const keys = instances.map((id) => new Contract(id).getFootprint());
const codes = new Set(Object.values(DEPLOYED.codes));
for (const { val } of (await api.getLedgerEntries(...keys)).entries) codes.add(Buffer.from(val.contractData.val.instance.executable.wasmHash.value).toString('hex'));
keys.push(...[...codes].map(code));

const daysLeft = async () => {
  const { sequence } = await api.getLatestLedger();
  const { entries } = await api.getLedgerEntries(...keys);
  return { found: entries.length, days: Math.min(...entries.map((e) => (e.liveUntilLedgerSeq - sequence) / DAY)) };
};
const before = await daysLeft();

for (const days of [179, 120, 60, 30]) {
  const tx = new TransactionBuilder(await api.getAccount(signer.publicKey()), { fee: '10000000', networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: days * DAY }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .setTimeout(60).build();
  try {
    const ready = await api.prepareTransaction(tx);
    ready.sign(signer);
    const { hash } = await api.sendTransaction(ready);
    const result = await api.pollTransaction(hash, { attempts: 30 });
    if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(result.status);
    break;
  } catch (error) {
    console.log(`${days} days is not possible: ${String(error.message ?? error).split('\n')[0].slice(0, 140)}`);
  }
}
const after = await daysLeft();
console.log(`${after.found} of ${keys.length} parts found. Shortest life: ${before.days.toFixed(1)} days before, ${after.days.toFixed(1)} days now.`);
if (after.found < keys.length || after.days < 30) process.exitCode = 1;
