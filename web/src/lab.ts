import { BlastError, crashTest, RpcGateway, type NetworkConfig, type PlannedCall, type Report, type Verdict } from '@blast-radius/engine';
import type { Town } from '@blast-radius/lock';
import { $, el, explain, short } from './dom.js';
import { Stage } from './stage.js';
import { headline, Names, VERDICT } from './words.js';

const ORDER: Verdict[] = ['breaks', 'hidden-break', 'changed', 'holds', 'cant-tell', 'not-affected'];
const worse = (a: Verdict | undefined, b: Verdict) => (a === undefined || ORDER.indexOf(b) < ORDER.indexOf(a) ? b : a);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Job {
  network: NetworkConfig;
  contract: string;
  newCode: string;
  town?: Town;
  plan?: PlannedCall[];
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

/** The crash-test part of the page: the stage, the verdict and the list of tests. */
export class Lab {
  readonly stage = new Stage($<SVGSVGElement>('#scene'));
  private readonly readout = $<HTMLElement>('#readout');
  private busy = false;

  showTown(town: Town): void {
    this.stage.setApps([{ id: town.shop, label: 'Shop' }, { id: town.club, label: 'Club' }, { id: town.lender, label: 'Lender' }]);
  }

  /** Returns null when another test is still running or this one could not run. */
  async run(job: Job): Promise<Report | null> {
    if (this.busy) return null;
    this.busy = true;
    document.body.dataset['testing'] = 'yes';
    $<HTMLElement>('#result').hidden = true;
    if (job.town) this.showTown(job.town);
    else this.stage.setApps([], short(job.contract));
    this.stage.reset();
    this.stage.approach();
    const started = performance.now();
    const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
    const states = new Map<string, Verdict>();
    let done = 0;
    try {
      this.readout.textContent = 'Reading the vault and the new code…';
      const [report] = await Promise.all([
        crashTest({
          ...job, gateway: gatewayFor(job.network),
          onProgress: (p) => {
            if (p.stage === 'finding-callers') this.readout.textContent = 'Reading who used this contract in the last seven days…';
            if (p.stage === 'testing') this.readout.textContent = p.transactions ? `Testing calls from ${p.transactions} real transactions…` : 'Repeating the calls of the plan…';
            if (p.stage !== 'result') return;
            this.readout.textContent = `${++done} ${done === 1 ? 'call' : 'calls'} tested, ${seconds()} s`;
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
      const broken = report.outcome === 'breaks';
      this.stage.finish(broken);
      for (const [id, verdict] of states) this.stage.setState(id, verdict);
      this.readout.textContent = `${report.tests.length} calls, each run four times, in ${seconds()} s. Nothing was changed.`;
      this.show(report, new Names(job.town ?? null, report.tests));
      return report;
    } catch (error) {
      this.stage.reset();
      this.readout.textContent = explain(error);
      if (!(error instanceof BlastError)) console.error(error);
      return null;
    } finally {
      this.busy = false;
      delete document.body.dataset['testing'];
    }
  }

  private show(report: Report, names: Names): void {
    const section = $<HTMLElement>('#result');
    section.hidden = false;
    section.dataset['outcome'] = report.outcome;
    $('#verdict').textContent = headline(report);
    const notes = report.notes.filter((n) => !n.startsWith('Simulated on public data') || report.network === 'mainnet');
    $('#verdict-more').textContent = [report.summary, ...notes].join(' ');
    const tests = [...report.tests].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict));
    $('#tests').replaceChildren(...tests.map((t) => el('li', { 'data-state': t.verdict },
      el('span', { class: 'sign' }, `${VERDICT[t.verdict].sign} ${VERDICT[t.verdict].word}`),
      el('span', { class: 'what' }, names.action(t)),
      el('span', { class: 'why' }, names.outcome(t)))));
    const list: [string, string][] = [
      ['Contract', report.contract], ['Code now', report.currentCode], ['New code', report.newCode], ['Test plan', report.testsHash],
      ['Functions tested', report.coverage.reached.join(', ') || 'none'],
      ['Functions not tested', report.coverage.notReached.join(', ') || 'none'],
      ['Functions removed', report.interface.removed.join(', ') || 'none'],
      ['Can be upgraded again', report.interface.canUpgradeAgain ? 'yes' : 'no'],
    ];
    $('#facts-list').replaceChildren(...list.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
  }
}
