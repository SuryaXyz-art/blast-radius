import { Keypair } from '@stellar/stellar-sdk';
import { hashPlan, TESTNET, type PlannedCall } from '@blast-radius/engine';
import {
  buildTown, DEPLOYED, Gate, newPeople, Refused, Sender, SoftwareBoard,
  type Board, type People, type Proposal, type Receipt, type Town, type TownStep,
} from '@blast-radius/lock';
import type { Desk, DeskUser } from './desk.js';
import { el, explain, isInView } from './dom.js';
import type { Lab } from './lab.js';
import { canUseBoard } from './serial-board.js';
import { CODE_NAME, type CodeName } from './words.js';

const STEPS: Record<TownStep, string> = {
  money: 'Play money arrived', people: 'Six people have accounts', contracts: 'Lock, vault and three apps are live',
  deposits: 'Three people saved money', shopping: 'All three apps were used',
};
const SAVED = 'blast-radius-town';

interface Entry { text: string; tx?: string; kind: 'done' | 'refused' | 'problem' }

interface Room {
  town: Town;
  people: People;
  board: Board;
  /** Every version is judged with the same calls. */
  plan: PlannedCall[] | null;
  proposal: Proposal | null;
  code: CodeName;
  /** Number of the last upgrade that went through. */
  finished: number | null;
}

/** One bolt of the lock. `action` stands next to it while it is closed. */
export const bolt = (name: string, open: boolean, detail: string, action: HTMLElement | null) =>
  el('li', { class: 'bolt', 'data-open': open }, el('span', { class: 'bar-metal', 'aria-hidden': 'true' }),
    el('div', {}, el('b', {}, name), el('span', {}, open ? detail : 'Locked')), open ? null : action);

/** The approval lock. Everything here is a real transaction on testnet, signed with keys made in this tab. */
export class LockRoom implements DeskUser {
  private readonly sender = new Sender(TESTNET);
  private room: Room | null = null;
  private log: Entry[] = [];
  private busy: string | null = null;
  private stamp: string | null = null;
  private built: TownStep[] = [];

  constructor(private readonly root: HTMLElement, private readonly lab: Lab, private readonly desk: Desk) {
    desk.join(this);
    this.restore();
    this.draw();
  }

  /** As soon as a real board is here, it comes first. */
  boardChanged(): void {
    if (!this.room && !this.busy) this.draw();
  }

  /** A press on the real button is as good as a click on "Ask for a press". The board then waits for the press that counts. */
  boardPressed(): boolean {
    const { room } = this;
    const p = room?.proposal;
    if (this.busy || !room || room.board !== this.desk.dabao || !p?.reportA || !p.reportB || p.boardApproved || !isInView(this.root)) return false;
    this.sign(room);
    return true;
  }

  private gate(room: Room): Gate {
    return new Gate(this.sender, room.town.gate);
  }

  /** Runs one action at a time and turns every refusal into something to look at. */
  private async act(what: string, job: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = what;
    this.stamp = null;
    this.draw();
    try {
      await job();
    } catch (error) {
      const text = explain(error);
      if (error instanceof Refused) this.stamp = text;
      this.log.unshift({ text, kind: error instanceof Refused ? 'refused' : 'problem' });
    }
    if (this.room) this.room.proposal = await this.gate(this.room).open().catch(() => this.room!.proposal);
    this.busy = null;
    this.save();
    this.draw();
  }

  private done(text: string, receipt?: Receipt): void {
    this.log.unshift({ text, kind: 'done', ...(receipt ? { tx: receipt.hash } : {}) });
  }

  private build(useDabao: boolean): void {
    // The browser only shows its device list right after a click, so this comes before everything else.
    const board: Promise<Board> = useDabao ? this.desk.connect() : Promise.resolve(new SoftwareBoard());
    void this.act(useDabao ? 'Choose the board in the list of your browser…' : 'Building your town…', async () => {
      const ready = await board;
      this.busy = 'Building your town…';
      this.built = [];
      this.draw();
      const people = newPeople();
      const town = await buildTown(this.sender, people, ready, (step, receipts) => {
        this.built.push(step);
        this.done(STEPS[step], receipts[0]);
        this.draw();
      });
      this.room = { town, people, board: ready, plan: null, proposal: null, code: 'vaultBad', finished: null };
    });
  }

  private guide(text: string): void {
    this.busy = text;
    this.draw();
  }

  private propose(room: Room, code: CodeName): void {
    void this.act('Making the list of tests and opening the proposal…', async () => {
      if (!room.plan) {
        // Looking is enough to find the calls. Each witness then sends them for real.
        const report = await this.lab.run({ network: TESTNET, contract: room.town.vault, newCode: DEPLOYED.codes[code], town: room.town, name: CODE_NAME[code], quick: true });
        if (!report) throw new Error('The crash test could not run. Try again.');
        room.plan = report.plan;
      }
      const opened = await this.gate(room).propose(room.people.owner, room.town.vault, DEPLOYED.codes[code], hashPlan(room.plan));
      room.code = code;
      this.done(`Proposal ${opened.id} is open: change the vault to ${CODE_NAME[code]}`, opened);
    });
  }

  private witness(room: Room, which: 1 | 2): void {
    void this.act(`Witness ${which} starts…`, async () => {
      const proposal = await this.mustBeOpen(room);
      const report = await this.lab.run({
        network: TESTNET, contract: room.town.vault, newCode: proposal.codeHash, town: room.town, name: CODE_NAME[room.code], ...(room.plan ? { plan: room.plan } : {}),
        onStep: (text) => this.guide(`Witness ${which} tests it for real. ${text}`),
      });
      if (!report || (report.outcome === 'holds' && !report.real)) throw new Error('The real test did not work, so the witness signs nothing. Try again.');
      const receipt = await this.gate(room).witness(which === 1 ? room.people.witnessA : room.people.witnessB, proposal, report);
      this.done(`Witness ${which} passed the code`, receipt);
    });
  }

  private sign(room: Room): void {
    void this.act(room.board instanceof SoftwareBoard ? 'The practice board signs…' : 'Waiting for the board…', async () => {
      const proposal = await this.mustBeOpen(room);
      // The lock would refuse this too. Asking first saves a person a useless press on the button.
      if (!proposal.reportA || !proposal.reportB) throw new Refused(8, 'Two witnesses must pass the crash test first.');
      const digest = await this.gate(room).digest(proposal.id);
      const signature = await this.desk.sign(room.board, digest, `proposal ${proposal.id}`, (text) => this.guide(text));
      this.done(`${room.board.name} approved exactly this proposal`, await this.gate(room).approve(room.people.owner, proposal.id, signature));
    });
  }

  private open(room: Room): void {
    void this.act('Asking the lock to change the vault…', async () => {
      const id = room.proposal?.id ?? room.finished ?? 1;
      const receipt = await this.gate(room).execute(room.people.owner, id);
      room.finished = id;
      this.done(`The vault now runs ${CODE_NAME[room.code]}`, receipt);
    });
  }

  private cancel(room: Room): void {
    void this.act('Withdrawing the proposal…', async () => {
      const proposal = await this.mustBeOpen(room);
      this.done(`Proposal ${proposal.id} was withdrawn`, await this.gate(room).cancel(room.people.owner, proposal.id));
    });
  }

  private async mustBeOpen(room: Room): Promise<Proposal> {
    const proposal = await this.gate(room).open();
    if (!proposal) throw new Refused(2, 'There is no open proposal.');
    return proposal;
  }

  // ---------------------------------------------------------------- drawing

  private draw(): void {
    const { room, busy } = this;
    const focus = document.activeElement?.id;
    this.root.setAttribute('aria-busy', String(busy !== null));
    this.root.replaceChildren(...[
      room ? this.drawDoor(room) : this.drawStart(),
      el('p', { class: 'lock-status', role: 'status' }, busy ?? ''),
      this.stamp ? el('p', { class: 'stamp', role: 'alert' }, el('b', {}, 'Refused'), el('span', {}, this.stamp)) : null,
      this.log.length > 0 ? this.drawLog() : null,
    ].filter((n) => n !== null));
    if (focus) document.getElementById(focus)?.focus();
  }

  private button(id: string, label: string, onclick: () => void, kind = ''): HTMLElement {
    return el('button', { type: 'button', id, class: kind, disabled: this.busy !== null, onclick }, label);
  }

  private drawStart(): HTMLElement {
    const steps = (Object.keys(STEPS) as TownStep[]).map((step) =>
      el('li', { 'data-done': this.built.includes(step) }, STEPS[step]));
    const here = this.desk.link === 'ready';
    const buttons = [
      canUseBoard ? this.button('build-dabao', here ? 'Build it for my Dabao' : 'Build it with a real Dabao board', () => this.build(true), here ? 'go' : '') : null,
      this.button('build', here ? 'Build it with a practice board' : 'Build my copy', () => this.build(false), here ? '' : 'go'),
    ];
    return el('div', { class: 'start' },
      this.busy && this.built.length > 0 ? el('ol', { class: 'building' }, ...steps) : null,
      el('div', { class: 'row' }, ...(here ? buttons : buttons.reverse())),
      canUseBoard ? null : el('p', { class: 'small' }, 'To approve with a real Dabao board, open this page in Chrome or Edge on a computer.'));
  }

  private drawDoor(room: Room): HTMLElement {
    const p = room.proposal;
    const opened = !p && room.finished !== null;
    return el('div', { class: 'door-wrap' },
      el('div', { class: 'door-side' },
        el('h3', {}, p ? `Proposal ${p.id}: ${CODE_NAME[room.code]}` : opened ? 'The vault was upgraded.' : 'Which code do you want in the vault?'),
        p ? el('p', {}, 'All three bolts must be open. Or try to skip them.')
          : opened ? el('p', {}, 'The approval is used up. The next change needs new witnesses and a new signature.')
          : el('p', {}, 'Anybody can propose. That alone changes nothing.'),
        el('div', { class: 'row' },
          p ? this.button('open', p.boardApproved ? 'Open the lock' : 'Force it open', () => this.open(room), p.boardApproved ? 'go' : 'danger') : null,
          p ? this.button('cancel', 'Withdraw the proposal', () => this.cancel(room)) : null,
          opened ? this.button('again', 'Use the old approval again', () => this.open(room), 'danger') : null,
          !p && room.finished === null ? this.button('propose-bad', 'Propose the tidy-up', () => this.propose(room, 'vaultBad')) : null,
          !p && room.finished === null ? this.button('propose-good', 'Propose the new feature', () => this.propose(room, 'vaultGood')) : null,
          opened ? this.button('restart', 'Start over with a new copy', () => this.restart()) : null)),
      el('ul', { class: 'bolts', 'data-all': opened || Boolean(p?.boardApproved) },
        bolt('Witness 1', opened || Boolean(p?.reportA), 'Tested it and passed it', p ? this.button('w1', 'Let witness 1 test it', () => this.witness(room, 1)) : null),
        bolt('Witness 2', opened || Boolean(p?.reportB), 'Tested it and passed it', p ? this.button('w2', 'Let witness 2 test it', () => this.witness(room, 2)) : null),
        bolt(room.board.name, opened || Boolean(p?.boardApproved), 'Signed this proposal only', p ? this.button('sign', room.board instanceof SoftwareBoard ? 'Sign' : 'Ask for a press', () => this.sign(room)) : null)),
      el('p', { class: 'small' }, 'For practice, the keys of both witnesses are in this tab. In real use they are two different computers, for example yours and a GitHub robot.'));
  }

  private drawLog(): HTMLElement {
    return el('ol', { class: 'log', 'aria-label': 'What happened, newest first', reversed: true }, ...this.log.map((entry) =>
      el('li', { 'data-kind': entry.kind }, el('span', {}, entry.kind === 'refused' ? `Refused: ${entry.text}` : entry.text),
        entry.tx ? el('a', { href: `https://stellar.expert/explorer/testnet/tx/${entry.tx}`, target: '_blank', rel: 'noopener' }, 'See the transaction') : null)));
  }

  // ---------------------------------------------------------------- surviving a reload

  private restart(): void {
    sessionStorage.removeItem(SAVED);
    this.room = null;
    this.log = [];
    this.built = [];
    this.stamp = null;
    this.draw();
  }

  /** Only for the practice board: its key and all others are play keys on testnet. */
  private save(): void {
    if (!this.room || !(this.room.board instanceof SoftwareBoard)) return;
    const { board, people, ...rest } = this.room;
    const secrets = Object.fromEntries(Object.entries(people).map(([name, key]) => [name, (key as Keypair).secret()]));
    sessionStorage.setItem(SAVED, JSON.stringify({ ...rest, secrets, board: board.secret(), log: this.log }));
  }

  private restore(): void {
    const text = sessionStorage.getItem(SAVED);
    if (!text) return;
    try {
      const { secrets, board, log, ...rest } = JSON.parse(text);
      const people = Object.fromEntries(Object.entries(secrets as Record<string, string>).map(([name, key]) => [name, Keypair.fromSecret(key)]));
      this.room = { ...rest, people: people as unknown as People, board: new SoftwareBoard(Keypair.fromSecret(board)) };
      this.log = log;
    } catch {
      sessionStorage.removeItem(SAVED);
    }
  }
}
