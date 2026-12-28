// Testnet puts contracts away when nobody uses them for a week. This keeps ours, and every contract that the
// README and docs/proof.md link to, for as long as the network allows. It also keeps the balances and the loan in the page's example.
//   npm run build && node scripts/keep-alive.mjs
import { readFile } from 'node:fs/promises';
import { Account, Contract, Keypair, Operation, rpc, SorobanDataBuilder, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { DEPLOYED, Sender } from '../lock/dist/index.js';

const root = new URL('../', import.meta.url);
const signer = Keypair.fromSecret((await readFile(new URL('.keys/deployer.txt', root), 'utf8')).trim());
const { town, plan } = JSON.parse(await readFile(new URL('web/src/demo-town.json', root), 'utf8'));
const { api } = new Sender(TESTNET);
const DAY = 17_280;

const code = (hash) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }));
const pages = (await Promise.all(['README.md', 'docs/proof.md'].map((page) => readFile(new URL(page, root), 'utf8')))).join('\n');
const linked = [...pages.matchAll(/testnet\/contract\/(C[A-Z2-7]{55})/g)].map((match) => match[1]);
const instances = [...new Set([DEPLOYED.runner, DEPLOYED.practice, DEPLOYED.workshop, ...Object.values(town), ...linked])];
const keys = instances.map((id) => new Contract(id).getFootprint());
const codes = new Set(Object.values(DEPLOYED.codes));
for (const { val } of (await api.getLedgerEntries(...keys)).entries) codes.add(Buffer.from(val.contractData.val.instance.executable.wasmHash.value).toString('hex'));
keys.push(...[...codes].map(code));

// A dry run of the example's calls tells which records they read.
const records = new Map();
await Promise.all(plan.map(async ({ contract, fn, args }) => {
  const call = new Contract(contract).call(fn, ...args.map((arg) => xdr.ScVal.fromXdr(arg, 'base64')));
  const tx = new TransactionBuilder(new Account(signer.publicKey(), '0'), { fee: '100', networkPassphrase: TESTNET.passphrase }).addOperation(call).setTimeout(0).build();
  const { transactionData, error } = await api.simulateTransaction(tx, undefined, 'record_allow_nonroot');
  if (error) throw new Error(`${fn} on ${contract}: ${error}`);
  for (const key of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()]) {
    // All records of the example have a key made of parts, such as ["Balance", person]. One-time numbers do not.
    if (key.type === 'contractData' && key.contractData.key.type === 'scvVec') records.set(key.toXdr('base64'), key);
  }
}));
if (records.size < plan.length / 2) throw new Error(`Only ${records.size} records of the example were found.`);
keys.push(...records.values());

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
