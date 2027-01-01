import { StrKey, xdr } from '@stellar/stellar-sdk';
import { discoverCalls, type Discovery } from './discover.js';
import { BlastError } from './errors.js';
import { RpcGateway, type Gateway } from './gateway.js';
import { judge, tally } from './judge.js';
import type { NetworkConfig, RunnerContract } from './networks.js';
import { decide, fromPlan, groupApps, hashTests, onlyAsked, saved, showValue, summarise, toPlan } from './report.js';
import { bundle } from './runner.js';
import { ContractSpec, diffInterface, findUpgrade } from './spec.js';
import { groupRealCalls, knownUsers, suggestReads } from './tests-from.js';
import { readRun } from './trace.js';
import type { Call, PlannedCall, Report, RunResult, TestCase, TestResult } from './types.js';
import type { ErrorNames } from './words.js';
import { findOperators, upgradeBuilder, type UpgradeBuilder } from './upgrade.js';

export interface CustomCall {
  label?: string;
  contract: string;
  function: string;
  args?: Record<string, unknown>;
}

export interface Limits {
  /** Recent transactions to read. */
  transactions: number;
  /** Different app-and-function pairs to test. */
  groups: number;
  /** Working calls wanted per pair. */
  perGroup: number;
  /** Real calls tried per pair before giving up. Old calls often fail today. */
  triesPerGroup: number;
  /** Read questions to try. */
  reads: number;
}

export const DEFAULT_LIMITS: Limits = { transactions: 60, groups: 14, perGroup: 2, triesPerGroup: 4, reads: 16 };

export type Progress =
  | { stage: 'loading' }
  | { stage: 'finding-callers' }
  | { stage: 'testing'; transactions: number }
  | { stage: 'result'; result: TestResult };

export interface CrashTestOptions {
  network: NetworkConfig;
  /** The live contract. */
  contract: string;
  /** Hash of the new code, already uploaded to the network. "sabotage" uses broken code on purpose. */
  newCode: string;
  /** Who upgrades. Found automatically for most contracts. */
  operator?: string;
  /** Name of the upgrade function. Found automatically for most contracts. */
  upgradeFn?: string;
  /** Calls to make right after the upgrade, such as `migrate`. */
  after?: CustomCall[];
  /** The team's own tests. */
  custom?: CustomCall[];
  /** Repeat exactly these calls instead of looking for new ones. This is how a second witness checks the first. */
  plan?: PlannedCall[];
  limits?: Partial<Limits>;
  gateway?: Gateway;
  onProgress?: (progress: Progress) => void;
  now?: () => Date;
}

interface Bench {
  /** Calls placed before the tested call in each kind of run. */
  control: Call[];
  candidate: Call[];
  sabotage: Call[] | null;
  run: (prefix: Call[], call: Call, lane: number) => Promise<RunResult>;
  names: ErrorNames;
}

export async function crashTest(options: CrashTestOptions): Promise<Report> {
  const { network, contract, onProgress = () => {}, now = () => new Date() } = options;
  const limits: Limits = { ...DEFAULT_LIMITS, ...options.limits };
  const gateway = options.gateway ?? new RpcGateway(network);

  onProgress({ stage: 'loading' });
  if (!StrKey.isValidContract(contract)) {
    throw new BlastError('BAD_INPUT', `"${contract}" is not a Stellar contract address.`, 'It starts with C and has 56 characters.');
  }
  const [state, { runner, spare, brokenCode }] = await Promise.all([gateway.contract(contract), pickRunner(gateway, network)]);
  if (!state) throw new BlastError('NOT_FOUND', `There is no live contract at this address on ${network.name}.`, 'Check the address and the network.');

  const newHash = options.newCode === 'sabotage' ? brokenCode : options.newCode.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(newHash)) throw new BlastError('BAD_INPUT', 'The code hash must have 64 hexadecimal characters.');
  const [oldSpec, newSpec] = await Promise.all([loadSpec(gateway, state.codeHash), loadSpec(gateway, newHash)]);
  if (!oldSpec) throw new BlastError('NOT_FOUND', "The contract's current code is not live on the network.", 'It may be archived. Restore it first.');
  if (!newSpec) {
    throw new BlastError(
      'NOT_UPLOADED',
      `The new code is not on ${network.name} yet.`,
      `Upload it first: stellar contract upload --wasm new.wasm --network ${network.name}. Uploading does not change your contract.`,
    );
  }

  const run: Bench['run'] = async (prefix, call, lane) => {
    // Stellar does not let a contract call itself again, so calls that go through our runner need the other one.
    const by = call.contract === runner.id && spare ? spare : runner;
    return readRun(await gateway.simulate(bundle([...prefix, call], by, network.passphrase), lane), by.id);
  };
  const swap = async (call: Call) => readRun(await gateway.simulate(bundle([call], runner, network.passphrase), 0), runner.id);

  const upgradeFn = findUpgrade(oldSpec, options.upgradeFn);
  if (!upgradeFn || (options.upgradeFn && upgradeFn.name !== options.upgradeFn)) {
    throw new BlastError('NOT_UPGRADEABLE', 'We could not find a function that replaces the code of this contract.', 'If it has another name, pass it with --upgrade-fn.');
  }

  const notes: string[] = [];
  const upgrade = await workingUpgrade({ options, contract, spec: oldSpec, upgradeFn, state, newHash, swap });
  const [same, broken] = await Promise.all([swap(upgrade(state.codeHash)), swap(upgrade(brokenCode))]);
  if (!same.ok) notes.push('The contract refuses its own code again, so the control run leaves out the upgrade.');
  if (!broken.ok) notes.push('The contract refuses the broken code, so tests are checked by following the call instead.');

  const bench: Bench = {
    control: same.ok ? [upgrade(state.codeHash)] : [],
    candidate: [upgrade(newHash), ...(await encodeAll(gateway, options.after ?? [])).map((t) => t.call)],
    sabotage: broken.ok ? [upgrade(brokenCode)] : null,
    run,
    names: new Map([[contract, new Map([...oldSpec.errorNames(), ...newSpec.errorNames()])]]),
  };

  if (!options.plan) onProgress({ stage: 'finding-callers' });
  const planned = options.plan && fromPlan(options.plan);
  const [found, custom]: [Discovery, TestCase[]] = await Promise.all([
    planned ? { calls: [], transactions: 0, fromLedger: 0, toLedger: 0 } : discoverCalls(gateway, contract, limits.transactions),
    encodeAll(gateway, options.custom ?? []),
  ]);
  onProgress({ stage: 'testing', transactions: found.transactions });

  const cases: TestCase[] = [];
  const results: TestResult[] = [];
  let ticket = 0;
  const test = async (candidate: TestCase): Promise<TestResult> => {
    const lane = ticket++;
    const item = { ...candidate, id: `t${lane + 1}` };
    const result = await runTest(item, contract, bench, lane);
    cases.push(item);
    results.push(result);
    onProgress({ stage: 'result', result });
    return result;
  };

  await Promise.all([
    ...realGroups(found, contract, upgradeFn.name, limits).map(async (group) => {
      let working = 0;
      for (const item of group.slice(0, limits.triesPerGroup)) {
        if (working >= limits.perGroup) break;
        if ((await test(item)).verdict !== 'cant-tell') working++;
      }
    }),
    ...(planned ?? []).map(test),
    ...(planned ? [] : suggestReads(contract, oldSpec, knownUsers(found.calls, contract), upgradeFn.name, limits.reads)).map(async (item, i) => {
      // A read must work today and must not save anything. Everything else is not a read.
      const today = await run([], item.call, i).catch(() => null);
      if (today?.ok && !today.writes) await test(item);
    }),
    ...custom.map(test),
  ]);

  return buildReport({ options, network, contract, state, newHash, runner, same, oldSpec, newSpec, upgradeFn: upgradeFn.name, upgrade: bench.candidate, found, cases, results, notes, now });
}

/** Tests one call. If a server stops answering, the whole test starts again on the next one. */
async function runTest(item: TestCase, target: string, bench: Bench, lane: number): Promise<TestResult> {
  for (const server of [lane, lane + 1]) {
    try {
      return await fourRuns(item, target, bench, server);
    } catch (error) {
      if (!(error instanceof BlastError) || error.code !== 'NETWORK') throw error;
    }
  }
  return {
    ...describeCase(item), before: null, after: null, reached: [], via: [], ledger: 0, verdict: 'cant-tell', error: null,
    reason: "Stellar's servers did not answer in time.",
  };
}

const describeCase = ({ id, call, source }: TestCase) => ({
  id, contract: call.contract, fn: call.fn, args: call.args.map(showValue), source,
});

/** The live code, the new code, broken code, and the live code again, all on one server. */
async function fourRuns(item: TestCase, target: string, bench: Bench, lane: number): Promise<TestResult> {
  const base = describeCase(item);
  const control = await bench.run(bench.control, item.call, lane);
  const calls = control.edges.filter((e) => e.to === target);
  const where = {
    reached: [...new Set(calls.map((e) => e.fn))],
    via: [...new Set(calls.flatMap((e) => (e.from && e.from !== target ? [e.from] : [])))],
    ledger: control.ledger,
  };
  if (!control.ok) {
    const verdict = judge({ control, candidate: control, sabotage: null, recheck: control, touchesTarget: calls.length > 0 }, bench.names);
    return { ...base, ...where, before: null, after: null, ...verdict };
  }
  const [candidate, sabotage] = await Promise.all([
    bench.run(bench.candidate, item.call, lane),
    bench.sabotage ? bench.run(bench.sabotage, item.call, lane) : null,
  ]);
  const recheck = await bench.run(bench.control, item.call, lane);
  const [before, after] = [shown(control), shown(candidate)];
  const verdict = judge({ control, candidate, sabotage, recheck, touchesTarget: calls.length > 0 }, bench.names);
  if (verdict.verdict === 'changed' && before !== after) verdict.reason = `Still works, but answers ${after} instead of ${before}.`;
  const result = { ...base, ...where, before, after, ...verdict };
  if (item.source.kind === 'read' || !['holds', 'changed'].includes(verdict.verdict)) return result;
  // Where a call comes from says nothing about what it does. The upgrade saves data too, so here the call runs without it.
  return { ...result, writes: (await bench.run([], item.call, lane)).writes };
}

const shown = (run: RunResult) => (run.value ? showValue(xdr.ScVal.fromXdr(run.value, 'base64')) : null);

/** Uses the first multi-call contract that is live. Its own tiny code doubles as the broken code. */
export async function pickRunner(gateway: Gateway, network: NetworkConfig) {
  const states = await Promise.all(network.runners.map((r) => gateway.contract(r.id)));
  const live = network.runners.flatMap((runner, i) => (states[i] ? [{ runner, code: states[i].codeHash }] : []));
  if (live[0]) return { runner: live[0].runner, spare: live[1]?.runner ?? null, brokenCode: live[0].code };
  throw new BlastError('NO_RUNNER', `No multi-call contract is live on ${network.name}.`, 'Deploy one and pass its address with --runner.');
}

async function loadSpec(gateway: Gateway, codeHash: string): Promise<ContractSpec | null> {
  const code = await gateway.code(codeHash);
  return code && ContractSpec.fromCode(code);
}

/** Finds an operator the contract accepts, by trying the upgrade in simulation. */
async function workingUpgrade(input: {
  options: CrashTestOptions;
  contract: string;
  spec: ContractSpec;
  upgradeFn: NonNullable<ReturnType<typeof findUpgrade>>;
  state: NonNullable<Awaited<ReturnType<Gateway['contract']>>>;
  newHash: string;
  swap: (call: Call) => Promise<RunResult>;
}): Promise<UpgradeBuilder> {
  const { options, contract, spec, upgradeFn, state, newHash, swap } = input;
  const operators: (string | null)[] = options.operator ? [options.operator]
    : upgradeFn.inputs.includes('Address') ? await findOperators(contract, spec, state, swap)
    : [null];
  let refusal: RunResult | null = null;
  for (const operator of operators.length > 0 ? operators : [null]) {
    const build = upgradeBuilder(contract, upgradeFn, operator);
    const attempt = await swap(build(newHash));
    if (attempt.ok) return build;
    refusal ??= attempt;
  }
  throw new BlastError(
    'SWAP_REFUSED',
    `The contract refused the new code: ${refusal?.error?.code ?? 'unknown error'}.`,
    'It may use a time delay or special permissions. Pass the right account with --operator, or the right function with --upgrade-fn.',
  );
}

function realGroups(found: Discovery, contract: string, upgradeFn: string, limits: Limits): TestCase[][] {
  return groupRealCalls(found.calls, (call) => call.contract === contract && call.fn === upgradeFn).slice(0, limits.groups);
}

async function encodeAll(gateway: Gateway, calls: CustomCall[]): Promise<TestCase[]> {
  const specs = new Map<string, Promise<ContractSpec | null>>();
  const specOf = (id: string) => {
    const known = specs.get(id) ?? gateway.contract(id).then((s) => (s ? loadSpec(gateway, s.codeHash) : null));
    specs.set(id, known);
    return known;
  };
  return Promise.all(calls.map(async (call) => {
    const label = call.label ?? call.function;
    if (!StrKey.isValidContract(call.contract)) throw new BlastError('BAD_INPUT', `Your test "${label}" has a wrong contract address.`);
    const spec = await specOf(call.contract);
    if (!spec?.functions.has(call.function)) throw new BlastError('BAD_INPUT', `Your test "${label}" calls "${call.function}", which that contract does not have.`);
    const args = call.args ?? {};
    const missing = spec.inputNames(call.function).filter((name) => !(name in args));
    if (missing.length > 0) throw new BlastError('BAD_INPUT', `Your test "${label}" needs a value for: ${missing.join(', ')}.`);
    try {
      return { id: '', call: { contract: call.contract, fn: call.function, args: spec.encode(call.function, args) }, source: { kind: 'custom' as const, label } };
    } catch (error) {
      throw new BlastError('BAD_INPUT', `Your test "${label}" has a value we can not use: ${(error as Error).message}`);
    }
  }));
}

function buildReport(input: {
  options: CrashTestOptions; network: NetworkConfig; contract: string; state: { codeHash: string }; newHash: string;
  runner: RunnerContract; same: RunResult; oldSpec: ContractSpec; newSpec: ContractSpec; upgradeFn: string; upgrade: Call[];
  found: Discovery; cases: TestCase[]; results: TestResult[]; notes: string[]; now: () => Date;
}): Report {
  const { network, contract, state, newHash, runner, same, oldSpec, newSpec, upgradeFn, upgrade, found, notes, now } = input;
  const inOrder = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const [tests, cases] = [inOrder(input.results), inOrder(input.cases)];
  const diff = diffInterface(oldSpec, newSpec, upgradeFn);
  const apps = groupApps(tests, contract);
  const counts = tally(tests.map((t) => t.verdict));
  const useful = tests.filter((t) => t.verdict !== 'cant-tell');
  const gaps = { onlyReads: onlyAsked(tests), unsent: 0 };
  const outcome = decide(counts, diff, gaps);

  const reached = new Set(useful.flatMap((t) => t.reached));
  const open = [...oldSpec.functions.keys()].filter((name) => !name.startsWith('__') && name !== upgradeFn);
  if (gaps.onlyReads) notes.push('None of these calls changes anything. Add one that does, such as a withdrawal, to get a real answer.');
  if (network.name === 'mainnet') notes.push('Tested on public data. This is not a finding against the project.');

  const ledgers = tests.map((t) => t.ledger).filter((l) => l > 0);
  return {
    schema: 'blast-radius/report@1',
    createdAt: now().toISOString(),
    network: network.name,
    contract,
    currentCode: state.codeHash,
    newCode: newHash,
    runner: runner.id,
    control: same.ok ? 'same-code' : 'plain',
    outcome,
    summary: summarise(outcome, counts, apps, diff, gaps),
    counts,
    interface: diff,
    coverage: { reached: open.filter((f) => reached.has(f)), notReached: open.filter((f) => !reached.has(f)) },
    apps,
    tests,
    scanned: { fromLedger: found.fromLedger, toLedger: found.toLedger, transactions: found.transactions },
    testedAtLedger: { min: Math.min(...ledgers, Infinity) === Infinity ? 0 : Math.min(...ledgers), max: Math.max(0, ...ledgers) },
    notes,
    upgrade: upgrade.map(saved),
    plan: toPlan(cases),
    testsHash: hashTests(cases),
  };
}

