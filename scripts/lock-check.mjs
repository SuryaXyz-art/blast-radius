// A lock for a contract of your own, on real testnet. Four people use it: a developer, two witnesses in the same moment,
// and an owner with a board. The developer and the witnesses only use the command line.
//   npm run lock-check
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { Address, Asset, Keypair, Operation, scValToNative, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { bytes, DEPLOYED, fund, Gate, hex, obedience, proposalDigest, Sender, SoftwareBoard } from '../lock/dist/index.js';

const start = Date.now();
const say = (text) => console.log(`${((Date.now() - start) / 1000).toFixed(0).padStart(3)}s  ${text}`);
let failures = 0;
function expect(what, ok, seen = '') {
  if (!ok) failures++;
  say(ok ? `ok      ${what}` : `FAIL    ${what}\n${seen}`);
}

const root = new URL('../', import.meta.url);
/** Another program with only one secret, as it would be on the computer of that person. */
const run = (secret, ...args) => new Promise((done) => {
  const child = spawn(process.execPath, ['cli/dist/main.js', ...args], { cwd: root, env: { ...process.env, ...secret } });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { text += part; });
  child.on('close', (code) => done({ code, text, last: text.trim().split('\n').at(-1) }));
});

const sender = new Sender(TESTNET);
const board = new SoftwareBoard();
const [developer, witnessA, witnessB, user] = Array.from({ length: 4 }, () => Keypair.random());
const who = (address) => new Address(address).toScVal();
const xlm = (amount) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: BigInt(amount) * 10_000_000n }));
/** A vault that obeys `admin`. */
const vault = async (by, admin) => scValToNative((await sender.send(by, Operation.createCustomContract({
  address: new Address(by.publicKey()), wasmHash: bytes(DEPLOYED.codes.vault), salt: crypto.getRandomValues(new Uint8Array(32)),
  constructorArgs: [who(admin), who(Asset.native().contractId(TESTNET.passphrase))],
}))).value);

await mkdir(new URL('.keys/', root), { recursive: true });
await Promise.all([fund(developer.publicKey()), fund(user.publicKey())]); // the witnesses get theirs from the command line
const { gate } = await Gate.create(sender, developer, {
  admin: developer.publicKey(), board: await board.publicKey(), witnessA: witnessA.publicKey(), witnessB: witnessB.publicKey(),
});
const [locked, free] = await Promise.all([vault(developer, gate.id), vault(user, user.publicKey())]);
say(`lock ${gate.id}`);
say(`contract ${locked}`);
for (const [fn, amount] of [['deposit', 100], ['withdraw', 5]]) {
  await sender.send(user, Operation.invokeContractFunction({ contract: locked, function: fn, args: [who(user.publicKey()), xlm(amount)] }));
}
const states = await Promise.all([obedience(sender, locked, gate.id), obedience(sender, locked, developer.publicKey()), obedience(sender, free, gate.id)]);
expect('only the lock can change the contract, and a contract that was not handed over is noticed',
  states.map(({ state }) => state).join() === 'obeys,refuses,refuses', JSON.stringify(states));

const secret = { PROPOSER_SECRET: developer.secret() };
const propose = (contract, code, file) => run(secret, 'propose', gate.id, contract, '--code', DEPLOYED.codes[code], '--json', `.keys/${file}.json`);
const [bad, stranger, elsewhere, good] = await Promise.all([
  propose(locked, 'vaultBad', 'lock-bad'),
  run({ PROPOSER_SECRET: witnessA.secret() }, 'propose', gate.id, locked, '--code', DEPLOYED.codes.vaultGood, '--json', '.keys/lock-no.json'),
  propose(free, 'vaultGood', 'lock-free'),
  propose(locked, 'vaultGood', 'lock-good'),
]);
expect('code that breaks something is not proposed', bad.code === 1 && bad.last === 'Not proposed. The lock did not get anything.', bad.text);
expect('nobody else can propose', stranger.code === 3 && /may propose at this lock/.test(stranger.text), stranger.text);
expect('a contract that does not obey the lock is not proposed', elsewhere.code === 3 && /does not obey the lock/.test(elsewhere.text), elsewhere.text);
expect('good code is proposed', good.code === 0, good.text);

const passed = await Promise.all([witnessA, witnessB].map((key) => run({ WITNESS_SECRET: key.secret() }, 'witness', gate.id, '--plan', '.keys/lock-good.json')));
expect('two witnesses pass it in the same moment', passed.every(({ code }) => code === 0), passed.map(({ text }) => text).join('\n'));

const proposal = await gate.open();
const digest = proposalDigest(TESTNET.passphrase, gate.id, proposal);
expect('the owner signs exactly what the contract checks', hex(digest) === hex(await gate.digest(proposal.id)));
const approved = await gate.approve(user, proposal.id, await board.sign(digest));
const done = await gate.execute(user, proposal.id);
const now = await obedience(sender, locked, gate.id);
expect('the contract runs the new code and still obeys only the lock', now.code === DEPLOYED.codes.vaultGood && now.state === 'obeys', JSON.stringify(now));
say(`approved in ${approved.hash}`);
say(`upgraded in ${done.hash}`);

say(failures === 0 ? 'Everything works.' : `${failures} checks failed.`);
process.exitCode = failures === 0 ? 0 : 1;
