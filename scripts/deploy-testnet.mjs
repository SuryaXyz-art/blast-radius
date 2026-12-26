// Puts the contracts on testnet and writes their addresses into the code.
//   npm run build && node scripts/deploy-testnet.mjs            new addresses for everything
//   npm run build && node scripts/deploy-testnet.mjs --codes    only uploads new code, the addresses stay
// Keys are made here and saved in .keys/, which never goes into the repository.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Address, Asset, hash, Keypair, Operation, scValToNative, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { DEPLOYED, fund, hex, Sender } from '../lock/dist/index.js';

const root = new URL('../', import.meta.url);
const file = (path) => new URL(path, root);
const sender = new Sender(TESTNET);

await mkdir(file('.keys'), { recursive: true });
let deployer;
try {
  deployer = Keypair.fromSecret((await readFile(file('.keys/deployer.txt'), 'utf8')).trim());
} catch {
  deployer = Keypair.random();
  await writeFile(file('.keys/deployer.txt'), deployer.secret());
}
await fund(deployer.publicKey());
console.log(`Deployer ${deployer.publicKey()}`);

const codes = {};
for (const [name, path] of Object.entries({
  gate: 'blast_gate', vault: 'blast_vault', vaultGood: 'blast_vault_v2_good', vaultBad: 'blast_vault_v2_bad', app: 'blast_app',
  practice: 'blast_practice', runner: 'blast_runner', book: 'blast_book',
})) {
  const wasm = await readFile(file(`contracts/wasm/${path}.wasm`));
  codes[name] = hex(hash(wasm));
  try {
    await sender.api.getContractWasmByHash(codes[name], 'hex');
    console.log(`${name.padEnd(10)} code ${codes[name]} (already there)`);
  } catch {
    const { hash: tx } = await sender.send(deployer, Operation.uploadContractWasm({ wasm }));
    console.log(`${name.padEnd(10)} code ${codes[name]} tx ${tx}`);
  }
}

const bytes = (h) => xdr.ScVal.scvBytes(Buffer.from(h, 'hex'));
async function deploy(name, args) {
  const { value } = await sender.send(deployer, Operation.createCustomContract({
    address: new Address(deployer.publicKey()), wasmHash: Buffer.from(codes[name], 'hex'), constructorArgs: args,
  }));
  const id = scValToNative(value);
  console.log(`${name.padEnd(10)} ${id}`);
  return id;
}

const onlyCodes = process.argv.includes('--codes');
const xlm = Asset.native().contractId(TESTNET.passphrase);
const runner = onlyCodes ? DEPLOYED.runner : await deploy('runner', []);
const practice = onlyCodes ? DEPLOYED.practice : await deploy('practice', [xdr.ScVal.scvMap(
  [['app', bytes(codes.app)], ['gate', bytes(codes.gate)], ['token', new Address(xlm).toScVal()], ['vault', bytes(codes.vault)]]
    .map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
)]);

const { gate, vault, vaultGood, vaultBad, app, book } = codes;
await writeFile(file('lock/src/testnet.ts'), `/** Written by scripts/deploy-testnet.mjs. */
export const DEPLOYED = ${JSON.stringify({ runner, practice, codes: { gate, vault, vaultGood, vaultBad, app, book } }, null, 2).replace(/"(\w+)":/g, '$1:').replaceAll('"', "'")};
`);
const networks = file('engine/src/networks.ts');
const text = await readFile(networks, 'utf8');
await writeFile(networks, text.replace(/(name: 'testnet'[\s\S]*?runners: \[)[^\]]*\]/, `$1{ id: '${runner}', layout: 'router-v1' }]`));
console.log('Addresses saved. Run npm run build again.');
