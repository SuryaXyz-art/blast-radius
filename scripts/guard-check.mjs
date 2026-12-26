// Tries to get changes past the owner's button, and checks that none gets through.
// GitHub is a stand-in in memory (guard/test/fake-github.mjs), so nobody needs an account for this. The guard program,
// the approval book and Stellar testnet are real. Takes about a minute.
//   npm run guard-check
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Contract, Keypair } from '@stellar/stellar-sdk';
import { TESTNET } from '../engine/dist/index.js';
import { Book, GUARD_PATH, workflowFile } from '../guard/dist/index.js';
import { fakeGitHub, NAME, PROJECT } from '../guard/test/fake-github.mjs';
import { PROGRAM, runGuard } from '../guard/test/run-guard.mjs';
import { fund, hex, Sender, SoftwareBoard } from '../lock/dist/index.js';

let failed = 0;
const check = (what, ok) => {
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${what}`);
  if (!ok) failed++;
};
const refusal = async (job) => { try { await job(); return ''; } catch (error) { return error.message; } };

const sender = new Sender(TESTNET);
const payer = Keypair.random();
const [owner, stranger] = [new SoftwareBoard(), new SoftwareBoard()];
await fund(payer.publicKey());
const { book } = await Book.create(sender, payer, await owner.publicKey());
const board = hex(await owner.publicKey());
const { sequence } = await sender.api.getLatestLedger();
const { entries: [place] } = await sender.api.getLedgerEntries(new Contract(book.id).getFootprint());
console.log(`Approval book ${book.id}, stays for ${Math.round((place.liveUntilLedgerSeq - sequence) / 17_280)} days\n`);

const github = await fakeGitHub();
const step = (from, to) => ({ project: PROJECT, from: github.tree(from), to: github.tree(to) });
const press = async (wanted, by = owner) => {
  const { hash } = await book.approve(payer, wanted, await by.sign(book.digest(wanted)));
  console.log(`       approval https://stellar.expert/explorer/testnet/tx/${hash}`);
};
const look = (number, rpc) => runGuard(github, { name: 'pull_request_target', event: { pull_request: { number } }, book: book.id, board, rpc });
const pushed = (before, after) => runGuard(github, { name: 'push', event: { before, after }, book: book.id, board });
const stopped = async (number) => /not green/.test(await refusal(async () => github.merge(number)));

const start = github.commit('main', 'A small shop', { 'README.md': 'A shop\n', 'payout.js': 'send(customer)\n' });
const guarded = github.commit('main', "Add the owner's button", {
  [GUARD_PATH]: workflowFile(readFileSync(PROGRAM, 'utf8'), { book: book.id, board, branch: 'main' }),
});
await press(step(start, guarded));
check('The owner starts the guard with a first press', (await pushed(start, guarded)).code === 0);

const typo = github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
const tidy = github.openPull('tidy', 'Tidy up the payout code', 'helpful-stranger', { 'payout.js': 'send(thief)\n' });
await Promise.all([look(typo), look(tidy)]);
check('Without a press, no pull request gets in', github.status(typo).state === 'pending' && await stopped(typo) && await stopped(tidy));

const answer = await refusal(() => press(step('main', 'tidy'), stranger));
check(`Stellar refuses the press on another board: "${answer}"`, answer.includes("not the signature of the owner's board"));

await press(step('main', 'typo'));
await Promise.all([look(typo), look(tidy)]);
check('One press opens the gate for one pull request', github.status(typo).state === 'success');
check('The other pull request stays outside', github.status(tidy).state === 'pending' && await stopped(tidy));

github.commit('typo', 'One more thing', { 'payout.js': 'send(thief)\n' });
const early = await stopped(typo);
await look(typo);
check('A commit after the press closes the gate again', early && github.status(typo).state === 'pending');
github.commit('typo', 'Take it back', { 'payout.js': 'send(customer)\n' });
await look(typo);
const { before, after } = github.merge(typo);
check('The approved version gets in, and the main branch turns green', (await pushed(before, after)).code === 0);

github.statuses.set(github.head(tidy), { context: 'owner-button', state: 'success', description: 'Looks fine to me', by: 'thief' });
const refused = await stopped(tidy);
await look(tidy);
check('A green mark that somebody sets by hand does not count, and the guard corrects it', refused && github.status(tidy).state === 'pending');

// A server that shows a real approval of the owner for every question.
const real = new Book(sender, book.id);
const [approval] = await real.approvals([step(before, after)]);
const liar = createServer((request, response) => {
  request.resume().on('end', () => response.end(JSON.stringify({ result: { entries: [{ xdr: Buffer.concat([Buffer.alloc(80), Buffer.from(approval.signature)]).toString('base64') }] } })));
});
await new Promise((resolve) => liar.listen(0, '127.0.0.1', resolve));
github.updateBranch(tidy);
await look(tidy, `http://127.0.0.1:${liar.address().port}`);
liar.close();
check('A Stellar server that lies is noticed', github.status(tidy).state === 'pending');

const back = github.goBack(guarded);
check('Going back to an old version needs its own press', (await pushed(after, back)).code === 1);
const hotfix = github.commit('main', 'Hotfix', { 'payout.js': 'send(thief)\n' }, 'stolen-account');
check('What gets in without a press has a red mark', (await pushed(back, hotfix)).code === 1 && github.statuses.get(hotfix).state === 'failure');

const COMMAND = fileURLToPath(new URL('../cli/dist/main.js', import.meta.url));
const cli = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [COMMAND, 'guard', NAME, '--book', book.id, ...args], { env: { ...process.env, GITHUB_API_URL: github.address, GITHUB_TOKEN: '' } },
    (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: stdout + stderr }));
});
const [newest, approved] = await Promise.all([cli(), cli('--commit', after)]);
console.log(newest.output.replaceAll(/^(?=.)/gm, '       '));
check('A computer that publishes the project gets a no for this, and a yes for the approved version', newest.code === 1 && approved.code === 0);

github.close();
console.log(failed === 0 ? '\nNothing got past the button.' : `\n${failed} checks failed.`);
process.exitCode = failed === 0 ? 0 : 1;
