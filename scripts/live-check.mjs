// The whole product on real testnet: build a town, test two upgrades, try to cheat the lock, then open it properly.
//   npm run live-check
import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { crashTest, RpcGateway, TESTNET } from '../engine/dist/index.js';
import { buildTown, DEPLOYED, Gate, newPeople, Refused, Sender, SoftwareBoard } from '../lock/dist/index.js';

const start = Date.now();
const say = (text) => console.log(`${((Date.now() - start) / 1000).toFixed(0).padStart(3)}s  ${text}`);
let failures = 0;
async function refused(what, job, words) {
  try {
    await job();
    failures++;
    say(`FAIL    ${what} was allowed`);
  } catch (error) {
    const right = error instanceof Refused && error.message.includes(words);
    if (!right) failures++;
    say(`${right ? 'refused' : 'FAIL   '} ${what}: ${error.message}`);
  }
}
function expect(what, ok) {
  if (!ok) failures++;
  say(`${ok ? 'ok     ' : 'FAIL   '} ${what}`);
}

const sender = new Sender(TESTNET);
const board = new SoftwareBoard();
const people = newPeople();
const town = await buildTown(sender, people, board, (step) => say(`built   ${step}`));
await mkdir(new URL('../.keys/', import.meta.url), { recursive: true });
await writeFile(new URL('../.keys/last-town.json', import.meta.url),
  JSON.stringify({ town, people: Object.fromEntries(Object.entries(people).map(([k, v]) => [k, v.secret()])) }, null, 2));
say(`gate ${town.gate}`);
say(`vault ${town.vault}`);

const gateway = new RpcGateway(TESTNET, { perServer: 4, gapMs: 60 });
const test = (newCode, plan) => crashTest({ network: TESTNET, contract: town.vault, newCode, gateway, ...(plan ? { plan } : {}) });
const list = (r) => r.tests.map((t) => `${t.contract === town.vault ? 'vault' : Object.keys(town).find((k) => town[k] === t.contract)}.${t.fn}=${t.verdict}`).join(' ');

const bad = await test(DEPLOYED.codes.vaultBad);
say(`bad code: ${bad.summary}\n      ${list(bad)}`);
expect('bad code breaks', bad.outcome === 'breaks');
expect('the club is a hidden break', bad.apps.find((a) => a.contract === town.club)?.verdict === 'hidden-break');
const good = await test(DEPLOYED.codes.vaultGood);
say(`good code: ${good.summary}\n      ${list(good)}`);
expect('good code holds', good.outcome === 'holds');

const gate = new Gate(sender, town.gate);
const { owner, witnessA, witnessB, alice } = people;
await refused('changing the vault without the lock', async () => {
  const { Address, Operation, xdr } = await import('@stellar/stellar-sdk');
  await sender.send(owner, Operation.invokeContractFunction({ contract: town.vault, function: 'upgrade',
    args: [xdr.ScVal.scvBytes(Buffer.from(DEPLOYED.codes.vaultBad, 'hex')), new Address(owner.publicKey()).toScVal()] }));
}, '#3');

const first = await gate.propose(owner, town.vault, DEPLOYED.codes.vaultBad, bad.testsHash);
let open = await gate.open();
await refused('a witness for bad code', () => gate.witness(witnessA, open, bad), 'refuses');
await refused('a witness with the report of other code', () => gate.witness(witnessA, open, good).catch((e) => { throw new Refused(null, e.message); }), 'something else');
await refused('upgrading without witnesses', () => gate.execute(owner, first.id), 'Two witnesses');
await gate.cancel(owner, first.id);

const second = await gate.propose(owner, town.vault, DEPLOYED.codes.vaultGood, good.testsHash);
open = await gate.open();
const [a, b] = await Promise.all([test(open.codeHash, good.plan), test(open.codeHash, good.plan)]);
expect('both witnesses ran the same tests', a.testsHash === open.testsHash && b.testsHash === open.testsHash);
await gate.witness(witnessA, open, a);
await refused('upgrading with one witness', () => gate.execute(owner, second.id), 'Two witnesses');
await refused('a stranger as witness', () => gate.witness(alice, open, b), 'not one of the two');
// The second witness is another program, as it would be on another computer.
await writeFile(new URL('../.keys/plan.json', import.meta.url), JSON.stringify(good.plan));
const cli = spawnSync(process.execPath, ['cli/dist/main.js', 'witness', town.gate, '--plan', '.keys/plan.json'],
  { encoding: 'utf8', cwd: new URL('../', import.meta.url), env: { ...process.env, WITNESS_SECRET: witnessB.secret() } });
expect(`the command line works as second witness: ${(cli.stdout + cli.stderr).trim().split('\n').at(-1)}`, cli.status === 0);
await refused('upgrading without the board', () => gate.execute(owner, second.id), 'board has not signed');
const digest = await gate.digest(second.id);
const forged = await new SoftwareBoard().sign(digest);
await refused('a forged signature', () => gate.approve(owner, second.id, forged), 'not from the approval board');
await gate.approve(owner, second.id, await board.sign(digest));
const done = await gate.execute(alice, second.id);
say(`upgraded in ${done.hash}`);
expect('the vault runs the new code', (await gateway.contract(town.vault)).codeHash === DEPLOYED.codes.vaultGood);
await refused('using the approval again', () => gate.execute(owner, second.id), 'only once');

say(failures === 0 ? 'Everything works.' : `${failures} checks failed.`);
process.exitCode = failures === 0 ? 0 : 1;
