#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { Gate, Sender } from '@blast-radius/lock';
import { BlastError, crashTest, hashPlan, NETWORKS, replay, TESTNET, type CrashTestOptions, type CustomCall, type PlannedCall, type Recording, type Report } from '@blast-radius/engine';
import { guard } from './guard.js';
import { painter, printReport, type Paint } from './print.js';

const HELP = `
Blast Radius: crash-test a Stellar contract upgrade on live data. Nothing is ever sent, except by "witness".

  stellar-blast <contract> --code <hash>      test code that is already uploaded
  stellar-blast <contract> --wasm <file>      test a local file (upload it first)
  stellar-blast <contract> --sabotage         test broken code, to see the alarm work
  stellar-blast --demo                        replay a recorded run, no internet needed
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

A witness signs with the key in the WITNESS_SECRET environment variable, and only when nothing breaks.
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

/** Runs the tests of the open proposal on this computer, and passes it only if nothing breaks. */
async function witness(gateId: string | undefined, planFile: string | undefined, paint: Paint): Promise<number> {
  if (!gateId || !StrKey.isValidContract(gateId) || !planFile) throw new BlastError('BAD_INPUT', 'Give the address of the lock and the test plan.', 'See --help.');
  const secret = process.env['WITNESS_SECRET'];
  if (!secret || !StrKey.isValidEd25519SecretSeed(secret)) throw new BlastError('BAD_INPUT', 'Put the secret key of the witness in WITNESS_SECRET.');
  const plan = await readPlan(planFile);
  const gate = new Gate(new Sender(TESTNET), gateId);
  const proposal = await gate.open();
  if (!proposal) throw new BlastError('NOT_FOUND', 'This lock has no open proposal.');
  if (hashPlan(plan) !== proposal.testsHash) throw new BlastError('BAD_INPUT', 'This test plan is not the one in the proposal.');
  const report = await crashTest({ network: TESTNET, contract: proposal.target, newCode: proposal.codeHash, plan });
  console.log(printReport(report, paint, false));
  if (report.outcome !== 'holds') {
    console.log(`Not passed. The witness signed nothing.`);
    return EXIT[report.outcome];
  }
  const { hash } = await gate.witness(Keypair.fromSecret(secret), proposal, report);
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

  const [contract, ...extra] = positionals;
  if (!contract || extra.length > 0) throw new BlastError('BAD_INPUT', 'Give exactly one contract address.', 'See --help.');
  if ([values.code, values.wasm, values.sabotage].filter(Boolean).length !== 1) {
    throw new BlastError('BAD_INPUT', 'Choose one of --code, --wasm or --sabotage.', 'See --help.');
  }

  const known = NETWORKS[values.network];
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
