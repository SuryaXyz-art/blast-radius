// Puts the contracts on testnet, and checks on the network that everything runs exactly the code in contracts/wasm.
// It deploys only what is missing or different, so it is safe to run again.
//   npm run deploy            upload, deploy, check, and write the addresses into the code
//   npm run deploy -- --check only compare, nothing is sent
// The key is made here and saved in .keys/, which never goes into the repository.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Address, Asset, hash, Keypair, Operation, scValToNative, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { DEPLOYED, fund, hex, Sender } from '../lock/dist/index.js';

const root = new URL('../', import.meta.url);
const file = (path) => new URL(path, root);
const onlyCheck = process.argv.includes('--check');
const sender = new Sender(TESTNET);
let deployer;
/** The account that pays. It is needed only when something has to be sent. */
async function payer() {
  if (deployer) return deployer;
  await mkdir(file('.keys'), { recursive: true });
  try {
    deployer = Keypair.fromSecret((await readFile(file('.keys/deployer.txt'), 'utf8')).trim());
  } catch {
    deployer = Keypair.random();
    await writeFile(file('.keys/deployer.txt'), deployer.secret());
  }
  if (!(await sender.account(deployer.publicKey()))) await fund(deployer.publicKey());
  return deployer;
}

let missing = 0;
const say = (name, state, detail) => console.log(`${name.padEnd(10)} ${state.padEnd(9)} ${detail}`);
/** Does what has to be done, or only counts it. */
async function change(name, job) {
  if (onlyCheck) {
    missing++;
    return say(name, 'MISSING', 'run "npm run deploy"');
  }
  return job();
}

// 1. The code. Its fingerprint is the SHA-256 of the file, so a difference of one bit is a different code.
const codes = {};
for (const [name, path] of Object.entries({
  gate: 'blast_gate', vault: 'blast_vault', vaultGood: 'blast_vault_v2_good', vaultBad: 'blast_vault_v2_bad', app: 'blast_app',
  practice: 'blast_practice', runner: 'blast_runner', book: 'blast_book', twin: 'blast_twin', coin: 'blast_coin',
})) codes[name] = { wasm: await readFile(file(`contracts/wasm/${path}.wasm`)) };
await Promise.all(Object.values(codes).map(async (code) => {
  code.hash = hex(hash(code.wasm));
  code.there = await sender.api.getContractWasmByHash(code.hash, 'hex').then(() => true, (error) => {
    if (error.code === 404) return false;
    throw error;
  });
}));
for (const [name, { wasm, hash: fingerprint, there }] of Object.entries(codes)) {
  if (there) say(name, 'code ok', fingerprint);
  else await change(name, async () => say(name, 'uploaded', (await sender.send(await payer(), Operation.uploadContractWasm({ wasm }))).hash));
}

// 2. The three contracts that everybody shares.
const bytes = (fingerprint) => xdr.ScVal.scvBytes(Buffer.from(fingerprint, 'hex'));
const contracts = {
  runner: { code: 'runner', args: [] },
  practice: { code: 'practice', args: [xdr.ScVal.scvMap(
    [['app', bytes(codes.app.hash)], ['gate', bytes(codes.gate.hash)], ['token', new Address(Asset.native().contractId(TESTNET.passphrase)).toScVal()], ['vault', bytes(codes.vault.hash)]]
      .map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  )] },
  workshop: { code: 'twin', args: [xdr.ScVal.scvVoid()] },
};
/** True when the contract runs the code of the file and was made with the same settings. */
async function fits(id, { code, args }) {
  if (!id) return false;
  const instance = await sender.api.getContractInstance(id).catch((error) => { if (error.code === 404) return null; throw error; });
  if (instance?.executable.type !== 'contractExecutableWasm' || hex(instance.executable.wasmHash.value) !== codes[code].hash) return false;
  const settings = args.filter(({ type }) => type !== 'scvVoid').map((arg) => arg.toXdr('base64'));
  const saved = (instance.storage ?? []).map(({ val }) => val.toXdr('base64'));
  return settings.every((setting) => saved.includes(setting));
}
const addresses = {};
for (const [name, plan] of Object.entries(contracts)) {
  addresses[name] = DEPLOYED[name];
  if (await fits(DEPLOYED[name], plan)) {
    say(name, 'live', DEPLOYED[name]);
    continue;
  }
  await change(name, async () => {
    const by = await payer();
    const { value, hash: tx } = await sender.send(by, Operation.createCustomContract({
      address: new Address(by.publicKey()), wasmHash: Buffer.from(codes[plan.code].hash, 'hex'), constructorArgs: plan.args,
    }));
    addresses[name] = scValToNative(value);
    // The network has the last word, not this script.
    for (let i = 0; i < 6 && !(await fits(addresses[name], plan)); i++) await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!(await fits(addresses[name], plan))) throw new Error(`${name} at ${addresses[name]} does not run the code of the file.`);
    say(name, 'deployed', `${addresses[name]} in ${tx}`);
  });
}

if (onlyCheck) {
  console.log(missing === 0 ? 'Testnet runs exactly the code in contracts/wasm.' : `${missing} parts are missing on testnet.`);
  process.exitCode = missing === 0 ? 0 : 1;
} else {
  // 3. The addresses go into the code.
  const { gate, vault, vaultGood, vaultBad, app, book, twin, coin } = Object.fromEntries(Object.entries(codes).map(([name, code]) => [name, code.hash]));
  const { runner, practice, workshop } = addresses;
  await writeFile(file('lock/src/testnet.ts'), `/** Written by scripts/deploy-testnet.mjs. */
export const DEPLOYED = ${JSON.stringify({ runner, practice, workshop, codes: { gate, vault, vaultGood, vaultBad, app, book, twin, coin } }, null, 2).replace(/"(\w+)":/g, '$1:').replaceAll('"', "'")};
`);
  const networks = file('engine/src/networks.ts');
  const text = await readFile(networks, 'utf8');
  await writeFile(networks, text.replace(/(name: 'testnet'[\s\S]*?runners: \[)[^\]]*\]/, `$1{ id: '${runner}', layout: 'router-v1' }]`));
  console.log('Everything is live, and the addresses are saved. Run npm run build again.');
}
