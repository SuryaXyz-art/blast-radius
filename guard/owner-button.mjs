// The owner's button. A change may only enter the main branch after the owner approved exactly this change with a
// press on a real button. The approvals are on Stellar, so nobody can fake one with a stolen GitHub account.
//
// This program needs no packages, never runs code from a pull request, and trusts no server: it checks the
// signature of the board itself. When in doubt it says no.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { env } = process;
const { BOOK, BOARD, GITHUB_API_URL: API, GITHUB_REPOSITORY: REPO } = env;
const RPC = env.STELLAR_RPC || 'https://soroban-testnet.stellar.org';
const NETWORK = env.STELLAR_NETWORK || 'Test SDF Network ; September 2015';
const WAIT_SECONDS = Number(env.WAIT_SECONDS ?? 900);
const NOTHING_YET = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // Git's fingerprint of a project without files
const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
const pause = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

async function ask(url, options) {
  const answer = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`${new URL(url).host} answered ${answer.status}`);
  return answer.json();
}

// ------------------------------------------------------------------ GitHub

const github = (path, body) => ask(`${API}/repos/${REPO}${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'owner-button' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

/** The fingerprint of all files in one commit. */
const version = async (commit) => (/^0+$/.test(commit) ? NOTHING_YET : (await github(`/git/commits/${commit}`)).tree.sha);

/** Our mark on a commit, as we saw it last. */
const marks = new Map();

/** Puts a mark on a commit, but only when it is news. */
async function mark(commit, state, description) {
  if (!marks.has(commit)) {
    const { statuses } = await github(`/commits/${commit}/status?per_page=100`);
    const now = statuses.find((status) => status.context === 'owner-button');
    marks.set(commit, now ? now.state + now.description : '');
  }
  if (marks.get(commit) === state + description) return;
  await github(`/statuses/${commit}`, { context: 'owner-button', state, description, target_url: `https://stellar.expert/explorer/testnet/contract/${BOOK}` });
  marks.set(commit, state + description);
  console.log(`${commit.slice(0, 8)} ${state}: ${description}`);
}

// ------------------------------------------------------------------ Stellar

const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const word = (n) => Buffer.from([0, 0, n >> 8, n & 255]);
/** The 32 bytes inside a contract address. */
const inside = (address) => {
  const bits = [...address].map((letter) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).slice(1, 33).map((byte) => Number.parseInt(byte, 2)));
};
const book = inside(BOOK);
const board = createPublicKey({ key: Buffer.from(`302a300506032b6570032100${BOARD}`, 'hex'), format: 'der', type: 'spki' });
const project = Buffer.alloc(8);
project.writeBigUInt64BE(BigInt(env.GITHUB_REPOSITORY_ID));

/** Did the board sign exactly this step, from one version of the project to the next? */
async function pressed(from, to) {
  const signed = sha256(Buffer.from('blast_radius_github_v1'), sha256(Buffer.from(NETWORK)), book, project, Buffer.from(from, 'hex'), Buffer.from(to, 'hex'));
  // The place of this approval in Stellar's storage: contract data (6) of a contract (1), under the key
  // [ "Step", signed bytes ] (a list is 16, a word 15, bytes 13), kept for good (1).
  const place = Buffer.concat([word(6), word(1), book, word(16), word(1), word(2), word(15), word(4), Buffer.from('Step'), word(13), word(32), signed, word(1)]);
  const { result, error } = await ask(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: [place.toString('base64')] } }),
  });
  if (error || !Array.isArray(result?.entries)) throw new Error('Stellar gave no clear answer');
  const [record] = result.entries;
  return record !== undefined && verify(null, signed, board, Buffer.from(record.xdr, 'base64').subarray(-64));
}

/** Asks Stellar until the owner has pressed or the time is over, and keeps the mark on the commit true. */
async function wait(commit, from, to, seconds, state, text) {
  if (from === to) {
    await mark(commit, 'success', 'No file is different, so this needs no press.');
    return true;
  }
  for (const end = Date.now() + seconds * 1000; ; await pause(6)) {
    const answer = await pressed(from, to).catch(() => null);
    if (answer) {
      await mark(commit, 'success', 'The owner pressed the button for exactly this change.');
      return true;
    }
    await mark(commit, state, answer === null ? 'Stellar does not answer. Still trying.' : text);
    if (Date.now() >= end) return false;
  }
}

// ------------------------------------------------------------------ what to do

/** Somebody wants to change the main branch. Stellar is asked often, GitHub only once a minute. */
async function watch(number, seconds) {
  for (const end = Date.now() + seconds * 1000; ; await pause(1)) {
    const { state, base: { ref, repo }, head } = await github(`/pulls/${number}`);
    if (state !== 'open' || ref !== repo.default_branch) return;
    marks.delete(head.sha); // somebody else may have put a false mark there
    const { behind_by: behind, base_commit: base } = await github(`/compare/${encodeURIComponent(ref)}...${head.sha}`);
    const left = Math.min(60, (end - Date.now()) / 1000);
    if (behind > 0) {
      await mark(head.sha, 'pending', `The ${ref} branch has moved on. Update this pull request first.`);
      if (left > 0) await pause(left);
    } else if (await wait(head.sha, base.commit.tree.sha, await version(head.sha), left, 'pending', 'Waiting for the owner to press the button.')) return;
    if (Date.now() >= end) return;
  }
}

/** Something is in the main branch already. Without a press it gets a red mark at once, and an alarm if nobody presses later. */
async function inspect({ before, after }) {
  if (/^0+$/.test(after)) return; // the branch was deleted
  if (await wait(after, await version(before), await version(after), WAIT_SECONDS, 'failure', 'This change got in without a press on the button.')) return;
  console.log('::error::Something is in the main branch that the owner did not approve with the button.');
  process.exitCode = 1;
}

const one = event.pull_request?.number ?? event.issue?.number;
if (env.GITHUB_EVENT_NAME === 'push') await inspect(event);
else if (one) await watch(one, WAIT_SECONDS);
else for (const pull of await github('/pulls?state=open&per_page=50')) await watch(pull.number, 0);
