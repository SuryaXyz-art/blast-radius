#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { fund, Gate, NOT_LOCKED, obedience, Sender } from '@blast-radius/lock';
import { BlastError, crashTest, hashPlan, NETWORKS, replay, TESTNET, type CrashTestOptions, type CustomCall, type PlannedCall, type Recording, type Report } from '@blast-radius/engine';
import { guard } from './guard.js';
import { painter, printReport, type Paint } from './print.js';

const HELP = `
Blast Radius: crash-test a Stellar contract upgrade on live data. Only "propose" and "witness" send something.

  stellar-blast <contract> --code <hash>      test code that is already uploaded
  stellar-blast <contract> --wasm <file>      test a local file (upload it first)
  stellar-blast <contract> --sabotage         test broken code, to see the alarm work
  stellar-blast --demo                        replay a recorded run, no internet needed
  stellar-blast propose <gate> <contract> --code <hash> --json <file>
                                              propose new code at an approval lock (testnet)
  stellar-blast witness <gate> --plan <file>  be a witness for an approval lock (testnet)
  stellar-blast guard <owner/name> --book <address>
                                              did the owner press for every change on GitHub?

Options
  --network <name>       mainnet (default) or testnet
  --tests <file>         your own calls, as JSON (see README)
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
WITNESS_SECRET. Both only do it when nothing breaks.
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

/** Runs the real engine on saved answers from Stellar. Always exits with 0, because the break is the point. */
async function demo(paint: Paint, showAll: boolean): Promise<number> {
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

/** Crash-tests new code, and proposes it at the lock only if nothing breaks. */
async function propose(gateId: string | undefined, options: CrashTestOptions, saveTo: string | undefined, paint: Paint): Promise<number> {
  if (!gateId || !StrKey.isValidContract(gateId)) throw new BlastError('BAD_INPUT', 'Give the address of the lock and of the contract.', 'See --help.');
  if (!saveTo) throw new BlastError('BAD_INPUT', 'Say where to save the report with --json. Both witnesses need it.');
  const key = secretKey('PROPOSER_SECRET', 'developer');
  const sender = new Sender(TESTNET);
  const gate = new Gate(sender, gateId);
  const { admin } = await gate.config();
  if (admin !== key.publicKey()) throw new BlastError('BAD_INPUT', `Only ${admin} may propose at this lock.`);
  const { state } = await obedience(sender, options.contract, gateId);
  if (state !== 'obeys') throw new BlastError('BAD_INPUT', NOT_LOCKED[state]);
  const report = await crashTest(options);
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  console.log(printReport(report, paint, false));
  if (report.outcome !== 'holds') {
    console.log('Not proposed. Nothing was sent.');
    return EXIT[report.outcome];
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
  const report = await crashTest({ network: TESTNET, contract: proposal.target, newCode: proposal.codeHash, plan });
  console.log(printReport(report, paint, false));
  if (report.outcome !== 'holds') {
    console.log(`Not passed. The witness signed nothing.`);
    return EXIT[report.outcome];
  }
  await giveMoney(sender, key.publicKey());
  const { hash } = await gate.witness(key, proposal, report);
  console.log(`Passed proposal ${proposal.id}. Transaction ${hash}`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      code: { type: 'string' }, wasm: { type: 'string' }, sabotage: { type: 'boolean' }, demo: { type: 'boolean' },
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
  const newCode = values.sabotage ? 'sabotage'
    : values.code ?? createHash('sha256').update(await readFile(values.wasm!)).digest('hex');
  const file = values.tests ? await readTestFile(values.tests) : {};

  const live = process.stderr.isTTY;
  let done = 0;
  const status = (text: string) => live && process.stderr.write(`\r\x1b[K${text}`);
  const options: CrashTestOptions = {
    network, contract, newCode,
    ...(values.operator ? { operator: values.operator } : {}),
    ...(values['upgrade-fn'] ? { upgradeFn: values['upgrade-fn'] } : {}),
    ...(values.plan ? { plan: await readPlan(values.plan) } : {}),
    ...(file.after ? { after: file.after } : {}),
    ...(file.calls ? { custom: file.calls } : {}),
    onProgress: (p) => {
      if (p.stage === 'loading') status('Reading the contract…');
      if (p.stage === 'finding-callers') status('Reading who used it this week…');
      if (p.stage === 'testing') status(`Testing calls from ${p.transactions} transactions…`);
      if (p.stage === 'result') status(`${++done} ${done === 1 ? 'call' : 'calls'} tested…`);
    },
  };

  if (proposing) return propose(positionals[1], options, values.json, paint).finally(() => status(''));
  const report = await crashTest(options).finally(() => status(''));
  console.log(printReport(report, paint, values.all ?? false));
  if (values.json) {
    await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Full report saved to ${values.json}`);
  }
  return EXIT[report.outcome];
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
