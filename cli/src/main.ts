#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { DEPLOYED, fund, Gate, NOT_LOCKED, obedience, Sender, type Town } from '@blast-radius/lock';
import { BlastError, crashTest, hashPlan, NETWORKS, replay, RpcGateway, TESTNET, type CrashTestOptions, type CustomCall, type PlannedCall, type Progress, type Recording, type Report } from '@blast-radius/engine';
import { realRun, repeatable, upload, type RealStep } from '@blast-radius/rehearsal';
import { guard } from './guard.js';
import { painter, printReport, type Paint } from './print.js';

const HELP = `
Blast Radius: crash-test a Stellar contract upgrade for real. It copies the contract and its apps to testnet, with their
code and their live data, puts the new code into a copy, and sends the same transactions to both. The contract itself is
only read, so this is safe for contracts on mainnet too.

  stellar-blast <contract> --code <hash>      test code that is already uploaded
  stellar-blast <contract> --wasm <file>      test a file (on testnet, it is uploaded for you)
  stellar-blast <contract> --sabotage         test broken code, to see the alarm work
  stellar-blast --demo                        the example of the page: a vault, three apps and a bad idea
  stellar-blast --replay                      show a recorded run again, no internet needed
  stellar-blast propose <gate> <contract> --code <hash> --json <file>
                                              propose new code at an approval lock (testnet)
  stellar-blast witness <gate> --plan <file>  be a witness for an approval lock (testnet)
  stellar-blast guard <owner/name> --book <address>
                                              did the owner press for every change on GitHub?

Options
  --network <name>       where the contract lives: mainnet (default) or testnet
  --quick                only look: nothing is copied and nothing is sent (not for propose and witness)
  --tests <file>         your own calls, as JSON (see docs/guide.md)
  --plan <file>          repeat the exact calls of a saved report
  --operator <address>   the account that upgrades, if it is not found
  --upgrade-fn <name>    the upgrade function, if it is not found
  --runner <address>     your own multi-call contract
  --rpc <url>            your own server (repeat for more)
  --json <file>          save the full report
  --all                  list every test
  --book <address>       the approval book of the owner's board
  --commit <sha>         check this commit, not the newest one
  --help

The developer proposes with the key in the PROPOSER_SECRET environment variable, a witness signs with the one in
WITNESS_SECRET. Both only do it when nothing breaks. The fees of a test are paid with play money from testnet's faucet.
"guard" uses GITHUB_TOKEN if there is one, because GitHub answers only 60 questions per hour without it.

Exit code: 0 holds, 1 breaks, 2 needs a person or no verdict, 3 could not run. For "guard": 0 approved, 1 not approved.
`;

const EXIT: Record<Report['outcome'], number> = { holds: 0, breaks: 1, review: 2, 'no-verdict': 2 };

interface TestFile {
  after?: CustomCall[];
  calls?: CustomCall[];
}

async function readTestFile(path: string): Promise<TestFile> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new BlastError('BAD_INPUT', `Could not read ${path}: ${(error as Error).message}`);
  }
  const file = data as TestFile;
  for (const key of ['after', 'calls'] as const) {
    const list = file?.[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((c) => typeof c?.contract !== 'string' || typeof c?.function !== 'string')) {
      throw new BlastError('BAD_INPUT', `In ${path}, "${key}" must be a list, and each entry needs "contract" and "function".`);
    }
  }
  return file;
}

/** The example of the page, with real transactions. Exits with 0 when it worked, because the break is the point. */
async function demo(paint: Paint, showAll: boolean): Promise<number> {
  const file = new URL('../../web/src/demo-town.json', import.meta.url);
  const { town, plan } = JSON.parse(await readFile(file, 'utf8')) as { town: Town; plan: PlannedCall[] };
  console.log(`\nA vault on Stellar testnet, and three apps that use it. Its new code renames one key in the storage.`);
  const { report, complete } = await test({ network: TESTNET, contract: town.vault, newCode: DEPLOYED.codes.vaultBad, plan });
  console.log(printReport(report, paint, showAll));
  return complete && report.outcome === 'breaks' ? 0 : EXIT['no-verdict'];
}

/** Runs the engine on saved answers from Stellar. Always exits with 0, because the break is the point. */
async function replayed(paint: Paint, showAll: boolean): Promise<number> {
  const file = new URL('../../examples/mainnet-sabotage.json.gz', import.meta.url);
  const recording = JSON.parse(gunzipSync(await readFile(file)).toString('utf8')) as Recording;
  const report = await replay(recording);
  console.log(`\nReplay of a real run from ${recording.recordedAt.slice(0, 16).replace('T', ' ')} UTC. The new code is broken on purpose.`);
  console.log(printReport(report, paint, showAll));
  return 0;
}

/** A saved report holds the plan. A file with only the plan works too. */
async function readPlan(path: string): Promise<PlannedCall[]> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new BlastError('BAD_INPUT', `Could not read ${path}: ${(error as Error).message}`);
  }
  const plan = Array.isArray(data) ? data : (data as { plan?: unknown } | null)?.plan;
  if (!Array.isArray(plan) || plan.length === 0) throw new BlastError('BAD_INPUT', `There is no test plan in ${path}.`, 'Make one with --json.');
  return plan as PlannedCall[];
}

function secretKey(name: string, who: string): Keypair {
  const secret = process.env[name];
  if (!secret || !StrKey.isValidEd25519SecretSeed(secret)) throw new BlastError('BAD_INPUT', `Put the secret key of the ${who} in ${name}.`);
  return Keypair.fromSecret(secret);
}

/** Everything here is on testnet, so a new key gets its play money by itself. */
async function giveMoney(sender: Sender, address: string): Promise<void> {
  if (!(await sender.account(address))) await fund(address);
}

const DOING: Record<RealStep, string> = {
  reading: 'Reading the live data behind these calls…', people: 'Making accounts that play the people…', code: 'Uploading the code to testnet…',
  copies: 'Copying every contract twice…', upgrade: 'Putting the new code into one copy of each pair…', calls: 'Sending the same calls to both…',
};

/** Writes over the same line again and again, when a person is watching. */
const status = (text: string) => process.stderr.isTTY && process.stderr.write(`\r\x1b[K${text}`);

interface TestOptions extends CrashTestOptions { payer?: Keypair }

/** Looks at the live network first, and then sends the same calls for real, on copies. `complete` is false when that was not possible. */
async function test({ payer, ...options }: TestOptions, quick = false): Promise<{ report: Report; complete: boolean }> {
  const gateway = new RpcGateway(options.network);
  let looked = 0;
  const onProgress = (p: Progress) => {
    if (p.stage === 'loading') status('Reading the contract…');
    if (p.stage === 'finding-callers') status('Reading who used it this week…');
    if (p.stage === 'testing') status(`Looking at calls from ${p.transactions} transactions…`);
    if (p.stage === 'result') status(`Looked at ${++looked} ${looked === 1 ? 'call' : 'calls'}…`);
  };
  try {
    const look = await crashTest({ ...options, gateway, onProgress });
    const useful = repeatable(look).length;
    if (quick || useful === 0) return { report: look, complete: true };
    let done = 0;
    try {
      const report = await realRun({
        report: look, network: options.network, gateway, sender: new Sender(TESTNET), ...(payer ? { payer } : {}),
        onStep: (step, txs) => txs ?? status(DOING[step]), onResult: () => status(`${++done} of ${useful} calls are on Stellar…`),
      });
      return { report, complete: true };
    } catch (error) {
      const { message, hint } = error as { message: string; hint?: string };
      return { report: { ...look, notes: [`The real run did not work, so this is only a first look: ${message}${hint ? ` ${hint}` : ''}`, ...look.notes] }, complete: false };
    }
  } finally {
    status('');
  }
}

/** Crash-tests new code, and proposes it at the lock only if nothing breaks. */
async function propose(gateId: string | undefined, options: TestOptions, saveTo: string | undefined, paint: Paint): Promise<number> {
  if (!gateId || !StrKey.isValidContract(gateId)) throw new BlastError('BAD_INPUT', 'Give the address of the lock and of the contract.', 'See --help.');
  if (!saveTo) throw new BlastError('BAD_INPUT', 'Say where to save the report with --json. Both witnesses need it.');
  const key = secretKey('PROPOSER_SECRET', 'developer');
  const sender = new Sender(TESTNET);
  const gate = new Gate(sender, gateId);
  const { admin } = await gate.config();
  if (admin !== key.publicKey()) throw new BlastError('BAD_INPUT', `Only ${admin} may propose at this lock.`);
  const { state } = await obedience(sender, options.contract, gateId);
  if (state !== 'obeys') throw new BlastError('BAD_INPUT', NOT_LOCKED[state]);
  const { report, complete } = await test(options);
  console.log(printReport(report, paint, false));
  if (report.outcome !== 'holds' || !complete) {
    console.log('Not proposed. The lock did not get anything.');
    return EXIT[report.outcome] || EXIT['no-verdict'];
  }
  await writeFile(saveTo, `${JSON.stringify(report, null, 2)}\n`);
  await giveMoney(sender, admin);
  const { id, hash } = await gate.propose(key, report.contract, report.newCode, report.testsHash);
  console.log(`Proposal ${id} is open for one day. Transaction ${hash}\nNow each witness needs ${saveTo} and runs: stellar-blast witness ${gateId} --plan ${saveTo}`);
  return 0;
}

/** Runs the tests of the open proposal on this computer, and passes it only if nothing breaks. */
async function witness(gateId: string | undefined, planFile: string | undefined, paint: Paint): Promise<number> {
  if (!gateId || !StrKey.isValidContract(gateId) || !planFile) throw new BlastError('BAD_INPUT', 'Give the address of the lock and the test plan.', 'See --help.');
  const key = secretKey('WITNESS_SECRET', 'witness');
  const plan = await readPlan(planFile);
  const sender = new Sender(TESTNET);
  const gate = new Gate(sender, gateId);
  const proposal = await gate.open();
  if (!proposal) throw new BlastError('NOT_FOUND', 'This lock has no open proposal.');
  if (hashPlan(plan) !== proposal.testsHash) throw new BlastError('BAD_INPUT', 'This test plan is not the one in the proposal.');
  const { report, complete } = await test({ network: TESTNET, contract: proposal.target, newCode: proposal.codeHash, plan });
  console.log(printReport(report, paint, false));
  if (report.outcome !== 'holds' || !complete) {
    console.log('Not passed. The witness signed nothing.');
    return EXIT[report.outcome] || EXIT['no-verdict'];
  }
  await giveMoney(sender, key.publicKey());
  const { hash } = await gate.witness(key, proposal, report);
  console.log(`Passed proposal ${proposal.id}. Transaction ${hash}`);
  return 0;
}

/** The fingerprint of a file. On testnet the file is really uploaded, so that its code can be tested. */
async function bring(path: string, send: boolean): Promise<{ code: string; payer?: Keypair }> {
  const wasm = await readFile(path).catch((error: Error) => { throw new BlastError('BAD_INPUT', `Could not read ${path}: ${error.message}`); });
  if (!send) return { code: createHash('sha256').update(wasm).digest('hex') };
  status('Uploading the file to testnet…');
  const payer = Keypair.random();
  await fund(payer.publicKey());
  const { code, tx } = await upload(new Sender(TESTNET), payer, wasm);
  status('');
  console.log(tx ? `Uploaded ${path} to testnet. Transaction ${tx}` : `${path} is on testnet already.`);
  return { code, payer };
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      code: { type: 'string' }, wasm: { type: 'string' }, sabotage: { type: 'boolean' }, demo: { type: 'boolean' }, replay: { type: 'boolean' }, quick: { type: 'boolean', default: false },
      network: { type: 'string', default: 'mainnet' }, tests: { type: 'string' }, plan: { type: 'string' }, operator: { type: 'string' },
      'upgrade-fn': { type: 'string' }, runner: { type: 'string' }, rpc: { type: 'string', multiple: true },
      book: { type: 'string' }, commit: { type: 'string' }, json: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || argv.length === 0) {
    console.log(HELP);
    return values.help ? 0 : 3;
  }
  const paint = painter(Boolean(process.stdout.isTTY) && !process.env['NO_COLOR']);
  if (values.demo) return demo(paint, values.all ?? false);
  if (values.replay) return replayed(paint, values.all ?? false);

  if (values.quick && ['witness', 'propose'].includes(positionals[0]!)) throw new BlastError('BAD_INPUT', 'A quick look is not enough for a lock. Leave --quick out.');
  if (positionals[0] === 'witness') return witness(positionals[1], values.plan, paint);
  if (positionals[0] === 'guard') return guard(positionals[1], values.book, values.commit, paint);

  const proposing = positionals[0] === 'propose';
  const [contract, ...extra] = proposing ? positionals.slice(2) : positionals;
  if (!contract || extra.length > 0) throw new BlastError('BAD_INPUT', 'Give exactly one contract address.', 'See --help.');
  if ([values.code, values.wasm, values.sabotage].filter(Boolean).length !== 1) {
    throw new BlastError('BAD_INPUT', 'Choose one of --code, --wasm or --sabotage.', 'See --help.');
  }

  const known = proposing ? TESTNET : NETWORKS[values.network];
  if (!known) throw new BlastError('BAD_INPUT', `Unknown network "${values.network}".`, 'Use mainnet or testnet.');
  const network = {
    ...known,
    ...(values.rpc ? { rpcUrls: values.rpc } : {}),
    ...(values.runner ? { runners: [{ id: values.runner, layout: 'router-v1' as const }] } : {}),
  };
  const { code, payer } = values.sabotage ? { code: 'sabotage' } : values.code ? { code: values.code } : await bring(values.wasm!, network.name === 'testnet' && !values.quick);
  const file = values.tests ? await readTestFile(values.tests) : {};

  const options: TestOptions = {
    network, contract, newCode: code, ...(payer ? { payer } : {}),
    ...(values.operator ? { operator: values.operator } : {}),
    ...(values['upgrade-fn'] ? { upgradeFn: values['upgrade-fn'] } : {}),
    ...(values.plan ? { plan: await readPlan(values.plan) } : {}),
    ...(file.after ? { after: file.after } : {}),
    ...(file.calls ? { custom: file.calls } : {}),
  };

  if (proposing) return propose(positionals[1], options, values.json, paint);
  const { report, complete } = await test(options, values.quick);
  console.log(printReport(report, paint, values.all ?? false));
  if (values.json) {
    await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Full report saved to ${values.json}`);
  }
  return EXIT[report.outcome] || (complete ? 0 : EXIT['no-verdict']);
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (error: unknown) => {
    if (error instanceof Error && error.name === 'Refused') {
      console.error(`\n${error.message}\n`);
    } else if (error instanceof BlastError) {
      console.error(`\n${error.message}${error.hint ? `\n${error.hint}` : ''}\n`);
    } else if (error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')) {
      console.error(`\n${error.message}\nSee --help.\n`);
    } else {
      console.error(error);
    }
    process.exitCode = 3;
  },
);
