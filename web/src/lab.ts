import { BlastError, crashTest, RpcGateway, type NetworkConfig, type PlannedCall, type RealResult, type Report, type Verdict } from '@blast-radius/engine';
import { hex, type Town } from '@blast-radius/lock';
import { hash, type Keypair } from '@stellar/stellar-sdk';
import { MONEY_FOR_A_RUN, realRun, repeatable, upload } from '@blast-radius/rehearsal';
import type { Desk } from './desk.js';
import { $, el, explain, short } from './dom.js';
import { onStellar } from './room.js';
import { Stage } from './stage.js';
import { details, headline, Names, STEPS, VERDICT, type Step, type Tested } from './words.js';

const ORDER: Verdict[] = ['breaks', 'hidden-break', 'changed', 'holds', 'cant-tell', 'not-affected'];
const worse = (a: Verdict | undefined, b: Verdict) => (a === undefined || ORDER.indexOf(b) < ORDER.indexOf(a) ? b : a);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Job {
  network: NetworkConfig;
  contract: string;
  newCode: string;
  /** The new code as a file. Then it takes the place of `newCode`. */
  file?: Uint8Array;
  town?: Town;
  plan?: PlannedCall[];
  /** What people call the new code. "The new code" when it has no name. */
  name?: string;
  /** Only look, and send nothing. That is enough to find the calls for a proposal. */
  quick?: boolean;
  /** Hears what happens right now, for a part of the page that is far away from the stage. */
  onStep?: (text: string) => void;
}

const gateways = new Map<string, RpcGateway>();
export function gatewayFor(network: NetworkConfig): RpcGateway {
  const known = gateways.get(network.name);
  if (known) return known;
  // Testnet has one server that is ours to use lightly; mainnet has three public ones that dislike hurry.
  const made = new RpcGateway(network, network.name === 'testnet' ? { perServer: 6, gapMs: 40 } : {});
  gateways.set(network.name, made);
  return made;
}

/** The crash-test part of the page: the stage, the verdict, the list of tests and the proof on Stellar. */
export class Lab {
  readonly stage = new Stage($<SVGSVGElement>('#scene'));
  private readonly readout = $<HTMLElement>('#readout');
  private readonly clock = $<HTMLElement>('#clock');
  private readonly result = $<HTMLElement>('#result');
  private readonly steps = $<HTMLElement>('#steps');
  private last: Promise<unknown> = Promise.resolve();
  private focus: HTMLElement | null = null;

  constructor(private readonly desk: Desk) {}

  showTown(town: Town): void {
    this.stage.setApps([{ id: town.shop, label: 'Shop' }, { id: town.club, label: 'Club' }, { id: town.lender, label: 'Lender' }]);
  }

  /** Takes the old result away, so that it can't be mistaken for an answer about another version. */
  clear(town: Town, message: string): void {
    this.result.hidden = true;
    this.showTown(town);
    this.stage.reset();
    this.readout.textContent = message;
    this.clock.textContent = '';
  }

  /** Runs one test at a time. A second one waits for its turn. Returns null when the test could not run. */
  run(job: Job): Promise<Report | null> {
    this.hold(true);
    const turn = this.last.then(() => this.test(job));
    this.last = turn;
    return turn.finally(() => { if (this.last === turn) this.hold(false); });
  }

  /** Nobody can choose another version while one is being tested. */
  private hold(testing: boolean): void {
    const focus = document.activeElement as HTMLElement | null;
    document.body.toggleAttribute('data-testing', testing);
    for (const part of document.querySelectorAll<HTMLFieldSetElement | HTMLButtonElement>('[data-waits]')) part.disabled = testing;
    if (testing) this.focus = focus;
    else if (document.activeElement === document.body) this.focus?.focus({ preventScroll: true });
  }

  private async test(job: Job): Promise<Report | null> {
    if (job.town) this.showTown(job.town);
    else this.stage.setApps([], short(job.contract));
    this.stage.reset();
    this.stage.approach();
    this.steps.replaceChildren();
    this.result.hidden = false;
    this.result.toggleAttribute('data-running', true);
    const started = performance.now();
    const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
    const ticking = setInterval(() => { this.clock.textContent = `${Math.floor((performance.now() - started) / 1000)} s`; }, 250);
    const tell = (text: string) => { this.readout.textContent = text; job.onStep?.(text); };
    // The account that pays gets ready while we look, so that nobody has to wait for it.
    const payer = job.quick ? null : this.desk.payer(MONEY_FOR_A_RUN);
    payer?.catch(() => {});
    try {
      if (job.file) job = { ...job, newCode: await this.bring(job.file, job.network, tell) };
      const look = await this.look(job, tell);
      const report = await this.repeat(job, look, payer, tell);
      this.stage.finish(report.outcome === 'breaks');
      const place = job.town ? 'the vault' : 'this contract';
      const count = `${report.tests.length} ${report.tests.length === 1 ? 'call' : 'calls'}`;
      this.readout.textContent = report.real ? `Done in ${seconds()} s. ${place[0]!.toUpperCase()}${place.slice(1)} itself was not touched.` : `Looked at ${count} in ${seconds()} s. Nothing was sent.`;
      this.show(report, new Names(job.town ?? null, report.tests), { code: job.name ?? 'the new code', place, sabotage: job.newCode === 'sabotage' });
      return report;
    } catch (error) {
      this.stage.reset();
      this.result.hidden = true;
      this.readout.textContent = explain(error);
      if (!(error instanceof BlastError)) console.error(error);
      return null;
    } finally {
      clearInterval(ticking);
      this.clock.textContent = '';
      this.result.toggleAttribute('data-running', false);
    }
  }

  /** The fingerprint of a file. On testnet, the file is really uploaded first. On mainnet, only its owner can do that. */
  private async bring(file: Uint8Array, network: NetworkConfig, tell: (text: string) => void): Promise<string> {
    if (network.name !== 'testnet') return hex(hash(file));
    this.step('file', null);
    tell(`${STEPS.file.now}…`);
    const { code, tx } = await upload(this.desk.sender, await this.desk.payer(MONEY_FOR_A_RUN), file);
    this.step('file', tx ? [tx] : []);
    return code;
  }

  /** Only reads. Finds the calls that use the contract, and tells which ones are worth sending. */
  private async look(job: Job, tell: (text: string) => void): Promise<Report> {
    this.step('looking', null);
    tell(`${STEPS.looking.now}…`);
    const states = new Map<string, Verdict>();
    const [look] = await Promise.all([
      crashTest({
        ...job, gateway: gatewayFor(job.network),
        onProgress: (p) => {
          if (p.stage === 'finding-callers') tell('Reading who used this contract in the last seven days…');
          if (p.stage !== 'result') return;
          const { contract, via, verdict } = p.result;
          for (const id of new Set([...via, ...(contract === job.contract ? [] : [contract])])) {
            this.stage.addApp(id, `${id.slice(0, 4)}…${id.slice(-3)}`);
            states.set(id, worse(states.get(id), verdict));
          }
        },
      }),
      // Long enough to see the sled move, even when the network is very fast.
      wait(1400),
    ]);
    this.step('looking', []);
    if (job.quick) for (const [id, verdict] of states) this.stage.setState(id, verdict);
    return look;
  }

  /** Does everything again for real, on copies. When that is not possible, the first look has to do, and the result says so. */
  private async repeat(job: Job, look: Report, payer: Promise<Keypair> | null, tell: (text: string) => void): Promise<Report> {
    const useful = repeatable(look).length;
    if (!payer || useful === 0) return look;
    const states = new Map<string, Verdict>();
    let done = 0;
    try {
      return await realRun({
        report: look, network: job.network, gateway: gatewayFor(job.network), sender: this.desk.sender, payer: await payer,
        onStep: (step, txs) => {
          this.step(step, txs);
          if (!txs) tell(`${STEPS[step].now}…`);
          if (step === 'upgrade' && txs) this.stage.hit();
        },
        onResult: ({ id, verdict }) => {
          tell(`${++done} of ${Math.max(useful, done)} calls are on Stellar…`);
          const test = look.tests.find((t) => t.id === id)!;
          for (const app of new Set([...test.via, ...(test.contract === job.contract ? [] : [test.contract])])) {
            states.set(app, worse(states.get(app), worse(test.verdict, verdict)));
            this.stage.setState(app, states.get(app)!);
          }
        },
      });
    } catch (error) {
      console.error(error);
      for (const test of look.tests) for (const app of test.via) this.stage.setState(app, test.verdict);
      return { ...look, notes: [`The real run did not work, so this is only a first look: ${explain(error)}`, ...look.notes] };
    }
  }

  /** One line of the story on Stellar. Null while it still happens. */
  private step(step: Step, txs: string[] | null): void {
    const { now, done } = STEPS[step];
    const links = step === 'calls' ? [] : (txs ?? []).map((tx, i) => onStellar('tx', tx, i === 0 ? 'See the transaction' : `and ${i + 1}`));
    const line = el('li', { 'data-step': step, 'data-done': txs !== null }, el('span', {}, txs ? done : `${now}…`), el('span', { class: 'links' }, ...links));
    const old = this.steps.querySelector(`[data-step="${step}"]`);
    if (old) old.replaceWith(line);
    else this.steps.append(line);
  }

  private show(report: Report, names: Names, tested: Tested): void {
    this.result.dataset['outcome'] = tested.sabotage && report.outcome === 'breaks' ? 'alarm' : report.outcome;
    $('#verdict').textContent = headline(report, tested);
    $('#verdict-more').textContent = details(report, tested);
    const real = new Map(report.real?.results.map((result) => [result.id, result]));
    const tests = [...report.tests].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict));
    $('#tests').replaceChildren(...tests.map((t) => el('li', { 'data-state': t.verdict },
      el('span', { class: 'sign' }, `${VERDICT[t.verdict].sign} ${VERDICT[t.verdict].word}`),
      el('span', { class: 'what' }, names.action(t)),
      el('span', { class: 'why' }, `${names.outcome(t)}${real.get(t.id)?.verdict === 'cant-tell' ? ' On a copy, even the old code fails.' : ''}`),
      this.proof(real.get(t.id)))));
    const [copy] = report.real?.copies ?? [];
    const list: [string, string | Node][] = [
      ['Contract', onStellar('contract', report.contract, report.contract, report.network)],
      ...(copy ? [
        ['Copy with the old code', onStellar('contract', copy.old, copy.old)],
        ['Copy with the new code', onStellar('contract', copy.new, copy.new)],
      ] as [string, Node][] : []),
      ['Code now', report.currentCode], ['New code', report.newCode], ['Test plan', report.testsHash],
      ['Functions tested', report.coverage.reached.join(', ') || 'none'],
      ['Functions not tested', report.coverage.notReached.join(', ') || 'none'],
      ['Functions removed', report.interface.removed.join(', ') || 'none'],
      ['Can be upgraded again', report.interface.canUpgradeAgain ? 'yes' : 'no'],
    ];
    $('#facts-list').replaceChildren(...list.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
  }

  /** The two real transactions behind one line. */
  private proof(result: RealResult | undefined): HTMLElement {
    if (!result) return el('span', { class: 'proof' }, 'Not sent');
    const sign = (verdict: Verdict) => VERDICT[verdict].sign;
    return el('span', { class: 'proof' },
      onStellar('tx', result.old.tx, `Old code ${sign(result.old.ok ? 'holds' : 'breaks')}`),
      onStellar('tx', result.new.tx, `New code ${sign(result.verdict)}`));
  }
}
