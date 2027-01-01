import { Address, Keypair, Operation, xdr } from '@stellar/stellar-sdk';
import {
  BlastError, loaded, onlyAsks, readRealAnswers, readRealRun, runnerArgs, SEVERITY, together, whatIsTouched,
  type Call, type Gateway, type NetworkConfig, type RealResult, type RealRun, type Report, type RunnerContract, type RunResult, type TestResult, type Touched,
} from '@blast-radius/engine';
import { DEPLOYED, fund, hex, Refused, type Attempt, type Sender } from '@blast-radius/lock';
import { missingCode } from './code.js';
import { contractsIn, copySet, intoScenes, type CopySet } from './copies.js';
import { inParts } from './parts.js';
import { readdress, type Moves } from './readdress.js';
import { asOriginal, compare, withRealRun, type Proof } from './verdict.js';

type SetupStep = RealRun['setup'][number]['step'];
export type RealStep = 'reading' | SetupStep | 'calls';

export interface RealOptions {
  /** The dry run. It tells which calls are worth repeating. */
  report: Report;
  /** Where the tested contract lives. It is only read. */
  network: NetworkConfig;
  gateway: Gateway;
  /** Everything is sent to testnet. */
  sender: Sender;
  /** An account with play money for the fees. Without one, or when it is nearly empty, a new one is made. */
  payer?: Keypair;
  /** Hears twice about each step: when it begins, and when its transactions are on the ledger. */
  onStep?: (step: RealStep, txs: string[] | null) => void;
  onResult?: (result: RealResult) => void;
}

/** The most serious calls come first. The rest keeps the verdict of the dry run. */
const MOST = { calls: 16, copies: 96 };
/** What fits into one transaction for copies, with some room to spare: 132,096 bytes, 200 records and 40 MB of memory. */
const ROOM = { bytes: 90_000, records: 150, copies: 24 };
/** Play money in XLM. Most calls cost less than one, but at a big contract they also pay rent for the new copies. */
const MONEY = { each: 100, everybody: 2_500, setup: 500 };
/** With this much play money, the payer has enough for any run. */
export const MONEY_FOR_A_RUN = MONEY.everybody + MONEY.setup;
const XLM = 10_000_000n;

/** A call that is repeated for real. */
interface Take {
  test: TestResult;
  call: Call;
  /** The real people who have to agree. */
  signers: string[];
  /** It changes nothing and nobody has to agree. */
  onlyAsks: boolean;
}

/** One set of copies, and the accounts that play the real people there. */
interface Stage extends CopySet {
  people: Map<string, Keypair>;
  /** Sends the calls that nobody has to sign. */
  extra: Keypair;
}

const SIDES = ['old', 'new'] as const;
type Side = (typeof SIDES)[number];
type Act = { takes: Take[] } & Record<Side, Stage>;

/**
 * The crash test for real. Every contract that takes part gets two copies on testnet, with the same code and the same
 * data. One copy keeps the old code. The other one really gets the new code. Then the same calls are really sent to
 * both, and the answer is what the ledger says. The original is only read.
 */
export async function realRun(options: RealOptions): Promise<Report> {
  const { report, sender, onStep = () => {} } = options;
  const real: RealRun = { startedAt: new Date().toISOString(), setup: [], copies: [], results: [] };
  const doing = async (step: SetupStep, job: () => Promise<string[]>) => {
    onStep(step, null);
    const txs = await job();
    real.setup.push(...txs.map((tx) => ({ step, tx })));
    onStep(step, txs);
  };

  onStep('reading', null);
  const { acts, chiefs, needs } = await prepare(options);
  onStep('reading', []);

  // Nobody can sign for a stranger, so new accounts play everybody who has to sign. The first chief changes the code.
  const boss = [...chiefs.values()][0] ?? Keypair.random();
  const everybody = [...new Set([boss, ...chiefs.values(), ...acts.flatMap((act) => SIDES.flatMap((side) => [act[side].extra, ...act[side].people.values()]))])];
  const pocket = Math.min(MONEY.each, Math.floor(MONEY.everybody / everybody.length));
  const payer = await richEnough(sender, options.payer, pocket * everybody.length + MONEY.setup);
  await doing('people', () => inParts(everybody, () => 1 / 90, async (part) => (await sender.send(payer, ...part.map((key) =>
    Operation.createAccount({ destination: key.publicKey(), startingBalance: String(pocket) })))).hash));

  const missing = await missingCode(needs, options.gateway, sender);
  if (missing.length > 0) await doing('code', () => inParts(missing, () => 1, async ([wasm]) => (await sender.send(payer, Operation.uploadContractWasm({ wasm: wasm! }))).hash));

  const orders = acts.flatMap((act) => SIDES.flatMap((side) => act[side].blueprints));
  await doing('copies', () => inParts(orders, ({ size, records }) => Math.max(size / ROOM.bytes, records / ROOM.records, 1 / ROOM.copies), async (part) =>
    (await sender.send(payer, Operation.invokeContractFunction({
      contract: DEPLOYED.workshop, function: 'build', args: [xdr.ScVal.scvVec(part.map(({ order }) => order))],
    }))).hash));
  real.copies = acts.flatMap((act) => act.old.blueprints.map(({ original }) => ({ original, old: act.old.moves.get(original)!, new: act.new.moves.get(original)! })))
    .sort((a, b) => Number(b.original === report.contract) - Number(a.original === report.contract));

  // The new code goes in through the contract's own upgrade function, signed by the account that plays the admin.
  const runner = sender.network.runners[0]!;
  const others = [...chiefs.values()].filter((key) => key !== boss);
  await doing('upgrade', () => inParts(acts, () => 1 / 12, async (part) => {
    const steps = part.flatMap((act) => report.upgrade.map((step) => moved(loaded(step), act.new.moves)));
    const landed = await sender.attempt([boss, ...others], through(runner, boss, steps), { sponsor: payer });
    const { ok, error } = outcome(landed);
    if (!ok) throw new BlastError('SWAP_REFUSED', `The copies refused the new code: ${error?.code}.`, `The transaction: ${landed.txHash}`);
    return landed.txHash;
  }));
  // If a copy still had the old code, every call would work, and nobody would know why.
  const codes = await Promise.all(acts.map((act) => codeAt(sender, act.new.moves.get(report.contract)!)));
  if (codes.some((code) => code !== report.newCode)) throw new BlastError('SWAP_REFUSED', 'The copies took the upgrade, but they do not run the new code.');

  onStep('calls', null);
  const plays = await Promise.allSettled(acts.map((act) => play(act, sender, payer, (result) => {
    real.results.push(result);
    options.onResult?.(result);
  })));
  const lost = plays.find((it) => it.status === 'rejected');
  if (real.results.length === 0 && lost) throw lost.reason;
  if (real.results.every(({ verdict }) => verdict === 'cant-tell')) {
    throw new BlastError('NOT_FOUND', 'These calls do not work on copies, not even with the old code. A date or an address inside the code can cause that.');
  }
  onStep('calls', [...new Set(real.results.flatMap((result) => [result.old.tx, result.new.tx]))]);
  real.results.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  return withRealRun(report, real, unsent(report, real.results).length);
}

/** The calls that tell something about the new code. Only these are worth a real transaction. */
export const repeatable = ({ tests }: Pick<Report, 'tests'>): TestResult[] => tests.filter(({ verdict }) => verdict !== 'cant-tell' && verdict !== 'not-affected');

/** Problems before everything else, and calls that change something before plain questions. */
const rank = (test: TestResult) => SEVERITY.indexOf(test.verdict) + (onlyAsks(test) ? SEVERITY.length : 0);

/** The calls that fit into one run, the most important ones first. */
const chosen = (report: Report) => repeatable(report).sort((a, b) => rank(a) - rank(b)).slice(0, MOST.calls);

/**
 * Calls that a pass needs, but that have no real result: everything we wanted to send, and every call that changes
 * something. Plain questions beyond the limit keep their first look.
 */
export function unsent(report: Report, results: RealResult[]): TestResult[] {
  const [sent, wanted] = [new Set(results.map(({ id }) => id)), new Set(chosen(report))];
  return repeatable(report).filter((test) => !sent.has(test.id) && (wanted.has(test) || !onlyAsks(test)));
}

/** Reads what the calls need, and decides who gets which copies. */
async function prepare({ report, network, gateway, sender }: RealOptions): Promise<{ acts: Act[]; chiefs: Map<string, Keypair>; needs: Touched }> {
  const picked = chosen(report).map((test) => ({ test, item: report.plan[report.tests.indexOf(test)]! }));
  const { upgrade, calls } = await whatIsTouched(gateway, network, { upgrade: report.upgrade, plan: picked.map(({ item }) => item) });
  const usable = picked.flatMap(({ test, item }, i) => {
    const touched = calls[i];
    if (!touched) return [];
    const signers = [...touched.signers];
    return [{ touched, take: { test, call: loaded(item), signers, onlyAsks: touched.writes.size === 0 && signers.length === 0 } }];
  });
  let copies = 0;
  const scenes = intoScenes(usable.map(({ touched }) => touched)).filter(({ touched }) => (copies += 2 * contractsIn(touched).length) <= MOST.copies);
  if (scenes.length === 0) throw new BlastError('NOT_FOUND', 'None of these calls can be repeated on copies.');

  const needs = together(upgrade, ...scenes.map(({ touched }) => touched));
  const records = new Map((await gateway.entries([...needs.keys.values()])).map(({ key, val }) => [key.toXdr('base64'), val]));
  const chiefs = new Map([...upgrade.signers].map((id) => [id, Keypair.random()]));
  const acts = scenes.map((scene): Act => {
    const stage = (): Stage => {
      const people = new Map([...scene.touched.signers].map((id) => [id, chiefs.get(id) ?? Keypair.random()]));
      const names = new Map([...chiefs, ...people].map(([id, key]) => [id, key.publicKey()]));
      return { ...copySet(scene, records, names, network, sender.network.passphrase), people, extra: Keypair.random() };
    };
    return { takes: scene.tests.map((i) => usable[i]!.take), old: stage(), new: stage() };
  });
  return { acts, chiefs, needs };
}

/** Sends the calls of one act to both sets of copies. */
async function play({ takes, ...stages }: Act, sender: Sender, sponsor: Keypair, onResult: (result: RealResult) => void): Promise<void> {
  const report = (take: Take, proofs: Record<Side, Proof>) => {
    const [old, now] = SIDES.map((side) => ({ ...proofs[side], run: asOriginal(proofs[side].run, reverse(stages[side].moves)) }));
    onResult(compare(take.test, old!, now!));
  };
  const askThem = async (questions: Take[]) => {
    if (questions.length === 0) return;
    const [old, now] = await Promise.all(SIDES.map((side) => askAll(sender, sponsor, stages[side], questions)));
    questions.forEach((take, i) => old![i] && now![i] && report(take, { old: old![i], new: now![i] }));
  };
  // From the old copies to the new ones: the same call, but every address is another one.
  const across = new Map([...stages.old.moves].map(([id, old]) => [old, stages.new.moves.get(id)!]));
  const send = async (take: Take) => {
    const team = (side: Side): [Keypair, ...Keypair[]] => {
      const [first = stages[side].extra, ...rest] = take.signers.map((id) => stages[side].people.get(id)!);
      return [first, ...rest];
    };
    const [oldCall, newCall] = SIDES.map((side) => moved(take.call, stages[side].moves)) as [Call, Call];
    // Asked before anything is sent, because after its call the old copy has other data.
    const agreed = await sender.agreement(team('old')[0].publicKey(), oldCall).catch(() => null);
    const like = agreed?.map((entry) => movedAgreement(entry, across));
    const [old, now] = await Promise.all([sender.attempt(team('old'), oldCall, { sponsor }), sender.attempt(team('new'), newCall, { sponsor, ...(like ? { like } : {}) })]);
    report(take, { old: { tx: old.txHash, run: outcome(old) }, new: { tx: now.txHash, run: outcome(now) } });
  };
  await Promise.all([askThem(takes.filter((take) => take.onlyAsks)), ...takes.filter((take) => !take.onlyAsks).map(send)]);
}

/** Questions change nothing, so all of them fit into one transaction. When they are too much for one, it takes more. */
async function askAll(sender: Sender, sponsor: Keypair, stage: Stage, takes: Take[]): Promise<Proof[]> {
  const runner = sender.network.runners[0]!;
  try {
    const landed = await sender.attempt([stage.extra], through(runner, stage.extra, takes.map(({ call }) => moved(call, stage.moves)), takes.length), { sponsor });
    return readRealAnswers(landed, runner.id).map((run) => ({ tx: landed.txHash, run }));
  } catch (error) {
    if (!(error instanceof Refused) || takes.length === 1) throw error;
    const half = takes.length >> 1;
    return [...await askAll(sender, sponsor, stage, takes.slice(0, half)), ...await askAll(sender, sponsor, stage, takes.slice(half))];
  }
}

/** What a call did, also when it failed inside of a runner and the transaction around it worked. */
const outcome = (landed: Attempt): RunResult => (landed.runner ? readRealAnswers(landed, landed.runner)[0] : undefined) ?? readRealRun(landed);

/** Fingerprint of the code that a contract on testnet runs now. */
async function codeAt(sender: Sender, contract: string): Promise<string | null> {
  const { executable } = await sender.api.getContractInstance(contract);
  return executable.type === 'contractExecutableWasm' ? hex(executable.wasmHash.value) : null;
}

const through = (runner: RunnerContract, by: Keypair, calls: Call[], mayFail = 0): Call =>
  ({ contract: runner.id, fn: 'exec', args: runnerArgs(by.publicKey(), calls, runner.layout, mayFail) });

const reverse = (moves: Moves): Moves => new Map([...moves].map(([from, to]) => [to, from]));

const moved = ({ contract, fn, args }: Call, moves: Moves): Call =>
  ({ contract: moves.get(contract) ?? contract, fn, args: args.map((arg) => readdress(arg, moves)) });

/** The same agreement, about the same call at other copies, and between the accounts that play the people there. */
function movedAgreement({ credentials, rootInvocation }: xdr.SorobanAuthorizationEntry, moves: Moves): xdr.SorobanAuthorizationEntry {
  const move = (part: xdr.SorobanAuthorizedInvocation): xdr.SorobanAuthorizedInvocation => {
    if (part.function.type !== 'sorobanAuthorizedFunctionTypeContractFn') return part;
    const { contractAddress, functionName, args } = part.function.contractFn;
    const id = Address.fromScAddress(contractAddress).toString();
    return new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress: new Address(moves.get(id) ?? id).toScAddress(), functionName, args: args.map((arg) => readdress(arg, moves)),
      })),
      subInvocations: part.subInvocations.map(move),
    });
  };
  return new xdr.SorobanAuthorizationEntry({ credentials: movedCredentials(credentials, moves), rootInvocation: move(rootInvocation) });
}

function movedCredentials(credentials: xdr.SorobanCredentials, moves: Moves): xdr.SorobanCredentials {
  const at = ({ address, nonce, signatureExpirationLedger, signature }: xdr.SorobanAddressCredentials) => {
    const id = Address.fromScAddress(address).toString();
    return new xdr.SorobanAddressCredentials({ address: new Address(moves.get(id) ?? id).toScAddress(), nonce, signatureExpirationLedger, signature });
  };
  if (credentials.type === 'sorobanCredentialsAddress') return xdr.SorobanCredentials.sorobanCredentialsAddress(at(credentials.address));
  if (credentials.type === 'sorobanCredentialsAddressV2') return xdr.SorobanCredentials.sorobanCredentialsAddressV2(at(credentials.addressV2));
  return credentials;
}

/** The payer, or a new account from the faucet when that one can't pay for everything. */
async function richEnough(sender: Sender, payer: Keypair | undefined, xlm: number): Promise<Keypair> {
  const has = payer ? await sender.money(payer.publicKey()) : 0n;
  if (payer && has >= BigInt(xlm) * XLM) return payer;
  // The faucet gives money only once to an account.
  const fresh = payer && has === 0n ? payer : Keypair.random();
  await fund(fresh.publicKey());
  return fresh;
}
