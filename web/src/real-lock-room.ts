import { StrKey } from '@stellar/stellar-sdk';
import { TESTNET } from '@blast-radius/engine';
import { Gate, hex, NOT_LOCKED, obedience, proposalDigest, type GateConfig, type Obedience, type Proposal, type Receipt } from '@blast-radius/lock';
import type { Desk, DeskUser } from './desk.js';
import { el, short } from './dom.js';
import type { Job } from './lab.js';
import { LiveRoom } from './live-room.js';
import { bolt } from './lock-room.js';
import { onStellar } from './room.js';
import { canUseBoard } from './serial-board.js';

/** Who works with a new lock. All of these are public addresses. */
export interface Crew { admin: string; witnessA: string; witnessB: string }

interface Lock { gate: Gate; config: GateConfig }

/** PowerShell writes a secret for one command in another way. */
const WINDOWS = /win/i.test(navigator.platform);

/** One ledger takes about five seconds. */
const hours = (ledgers: number) => Math.max(Math.round((ledgers * 5) / 3600), 1);

/**
 * A lock that guards a real contract. The developer and both witnesses work on their own computers, with the command line.
 * The page shows live how far they are, and the owner only has to press the button.
 */
export class RealLockRoom extends LiveRoom implements DeskUser {
  private lock: Lock | null = null;
  private proposal: Proposal | null = null;
  /** What the contract in the proposal thinks of the lock. */
  private target: Obedience | null = null;
  private ledger = 0;
  /** What was done here. A slow server may still show the time before that. */
  private approved = 0;
  private finished = 0;
  private log: { text: string; tx?: string }[] = [];

  /** `test` runs a crash test on the stage above. `shown` hears which lock is on the screen. */
  constructor(root: HTMLElement, desk: Desk, private readonly test: (job: Job) => void, private readonly shown: (lock: string) => void) {
    super(root, desk);
    desk.join(this);
  }

  boardChanged(): void {
    if (this.lock) this.draw();
  }

  /** A press is as good as a click on "Approve with the button". The board then waits for the press that counts. */
  boardPressed(): boolean {
    if (this.busy || this.open === 0 || this.practising || !this.inView) return false;
    if (!this.strange) {
      this.approve(true);
      return true;
    }
    this.problem = 'Your Dabao works: I felt that press. But read the warning first.';
    this.draw();
    return true;
  }

  protected readonly pause = 10_000;

  protected get open(): number {
    return this.proposal?.reportA && this.proposal.reportB && !this.proposal.boardApproved && this.left >= 0 ? 1 : 0;
  }

  /** How many ledgers the proposal still has. */
  private get left(): number {
    return this.proposal ? this.proposal.expires - this.ledger : 0;
  }

  /** A lock can guard several contracts. A thief with the key of the developer could try to slip in another one. */
  private get strange(): boolean {
    return this.proposal !== null && this.desk.memory.locks[this.lock!.gate.id] !== this.proposal.target;
  }

  private get practising(): boolean {
    return this.lock !== null && this.desk.isPractice(hex(this.lock.config.board));
  }

  show(id: string): void {
    void this.act('Asking Stellar…', () => this.enter(id));
  }

  /** Makes a lock for other people. It costs nothing but play money, and nobody has to give a secret away. */
  make(crew: Crew, useDabao: boolean): void {
    void this.act('Asking the board…', async () => {
      for (const address of Object.values(crew)) if (!StrKey.isValidEd25519PublicKey(address)) throw new Error(`"${address}" is not an account on Stellar. It starts with G and has 56 characters.`);
      if (crew.witnessA === crew.witnessB) throw new Error('The two witnesses must be different, or one person could pass everything alone.');
      const key = await (await this.desk.choose(useDabao)).publicKey();
      this.say('Making your lock on Stellar. This takes about ten seconds…');
      const { gate, receipt } = await Gate.create(this.desk.sender, await this.desk.payer(), { ...crew, board: key });
      await this.enter(gate.id);
      this.done('This lock was made', receipt);
    });
  }

  private async enter(id: string): Promise<void> {
    if (!StrKey.isValidContract(id)) throw new Error('The address of a lock starts with C and has 56 characters.');
    const gate = new Gate(this.desk.sender, id);
    const config = await gate.config();
    if (this.lock?.gate.id !== id) Object.assign(this, { log: [], approved: 0, finished: 0 });
    this.lock = { gate, config };
    this.proposal = this.target = null;
    await this.look().catch((error) => { this.lock = null; throw error; });
    this.plan();
    this.shown(id);
  }

  protected async look(): Promise<boolean> {
    const { lock, proposal: before } = this;
    if (!lock) return false;
    const [open, { sequence }] = await Promise.all([lock.gate.open(), this.desk.sender.api.getLatestLedger()]);
    const now = open && open.id > this.finished ? { ...open, boardApproved: open.boardApproved || open.id === this.approved } : null;
    const same = JSON.stringify(now) === JSON.stringify(before);
    const old = before && now?.id !== before.id ? await this.examine(before.target) : null;
    // The contract may get its new admin at any moment, so a contract that does not obey is asked again every time.
    const target = !now ? null : same && this.target?.state === 'obeys' ? this.target : await this.examine(now.target);
    if (this.lock !== lock || this.proposal !== before) return false; // somebody clicked in the meantime
    const news = !same || target?.state !== this.target?.state;
    const passed = this.open > 0;
    Object.assign(this, { proposal: now, target, ledger: sequence });
    if (before && old) this.done(old.code === before.codeHash ? `Proposal ${before.id} was carried out` : `Proposal ${before.id} was withdrawn or replaced`);
    if (now && now.id !== before?.id) {
      this.desk.memory.locks[lock.gate.id] ??= now.target;
      if (this.open === 0) this.notify(`Somebody wants to put new code into ${short(now.target)}`, 'Two witnesses test it first.');
    }
    if (!passed && this.open > 0) this.notify(`Proposal ${now!.id} waits for your button`, 'Both witnesses have passed the new code.');
    return news;
  }

  private examine(contract: string): Promise<Obedience> {
    return obedience(this.desk.sender, contract, this.lock!.gate.id);
  }

  private done(text: string, receipt?: Receipt): void {
    this.log.unshift({ text, ...(receipt ? { tx: receipt.hash } : {}) });
  }

  private approve(useDabao: boolean): void {
    void this.act('Asking the board…', async () => {
      const board = await this.desk.choose(useDabao);
      const [{ gate, config }, proposal] = [this.lock!, this.proposal!];
      // Built from what is on the screen, so the board signs exactly what the person has read.
      const digest = proposalDigest(TESTNET.passphrase, gate.id, proposal);
      const signature = await this.desk.sign(board, digest, `proposal ${proposal.id}`, (text) => this.say(text), config.board);
      this.say('Writing the approval on Stellar…');
      this.done(`You approved proposal ${proposal.id}`, await gate.approve(await this.desk.payer(), proposal.id, signature));
      this.approved = proposal.id;
      this.proposal = { ...proposal, boardApproved: true };
    });
  }

  private carryOut(): void {
    void this.act('The lock puts the new code in…', async () => {
      const { id, target } = this.proposal!;
      this.done(`${short(target)} runs the new code`, await this.lock!.gate.execute(await this.desk.payer(), id));
      this.finished = id;
      this.proposal = this.target = null;
    });
  }

  // ---------------------------------------------------------------- drawing

  protected content(): (Node | null)[] {
    return [this.drawStatus(), this.drawStamp(), ...(this.lock ? this.drawLock(this.lock) : [])];
  }

  private drawLock({ gate, config }: Lock): (Node | null)[] {
    return [
      this.proposal ? this.drawProposal(this.proposal, config) : this.drawWaiting(),
      this.log.length > 0 ? el('ol', { class: 'log', reversed: true }, ...this.log.map(({ text, tx }) =>
        el('li', { 'data-kind': 'done' }, el('span', {}, text), tx ? onStellar('tx', tx, 'See the transaction') : null))) : null,
      this.drawManual(gate.id, config),
      this.drawLive(),
    ];
  }

  private drawWaiting(): HTMLElement {
    return el('div', { class: 'door-side' }, el('h3', {}, 'Nothing is waiting at this lock.'),
      el('p', {}, 'When the developer proposes new code, it appears here by itself.'));
  }

  private drawProposal(p: Proposal, config: GateConfig): HTMLElement {
    const [mine, ready, late] = [this.practising, this.open > 0, this.left < 0];
    const board = late ? null : !ready ? el('span', {}, 'After both witnesses')
      : this.strange ? el('span', {}, 'Read the warning first')
      : mine ? this.button('real-approve', 'Approve (practice)', () => this.approve(false))
      : canUseBoard ? this.button('real-approve', 'Approve with the button', () => this.approve(true), 'go')
      : el('span', {}, 'To press, open this page in Chrome or Edge on a computer.');
    const warning = (title: string, text: string, action: HTMLElement | null = null) =>
      el('p', { class: 'stamp', role: 'alert' }, el('b', {}, title), el('span', {}, text), action);
    const accept = () => {
      this.desk.memory.locks[this.lock!.gate.id] = p.target;
      this.desk.save();
      this.problem = null;
      this.draw();
    };
    return el('div', { class: 'door-wrap' },
      el('div', { class: 'door-side' },
        el('h3', {}, `Proposal ${p.id}: new code for ${short(p.target)}`),
        this.strange ? warning('Careful', `This proposal is for another contract than the ones before: ${p.target}.`, this.button('real-accept', 'That is right', accept)) : null,
        el('p', {}, 'Fingerprint of the code: ', el('code', {}, p.codeHash)),
        el('p', {}, late ? 'This proposal has expired. The developer has to propose it again.' : `It stays open for about ${hours(this.left)} more ${hours(this.left) === 1 ? 'hour' : 'hours'}.`),
        this.target && this.target.state !== 'obeys' ? warning('Not locked', NOT_LOCKED[this.target.state]) : null,
        el('div', { class: 'row' },
          p.boardApproved && !late ? this.button('real-open', 'Open the lock', () => this.carryOut(), 'go') : null,
          this.button('real-test', 'See what it breaks', () => this.test({ network: TESTNET, contract: p.target, newCode: p.codeHash })),
          onStellar('contract', p.target, 'See the contract on Stellar'))),
      el('ul', { class: 'bolts', 'data-all': p.boardApproved },
        bolt('Witness 1', p.reportA !== null, 'Tested it and passed it', el('span', {}, short(config.witnessA))),
        bolt('Witness 2', p.reportB !== null, 'Tested it and passed it', el('span', {}, short(config.witnessB))),
        bolt(mine ? 'Practice board' : 'Your board', p.boardApproved, 'Signed this proposal only', board)));
  }

  private drawManual(gate: string, { admin, witnessA, witnessB }: GateConfig): HTMLElement {
    const contract = this.proposal?.target ?? '<contract>';
    // Every word stays whole, so that no line ends in the middle of "--code".
    const run = (secret: string, command: string) => el('pre', {},
      ...`${WINDOWS ? `$env:${secret}='S…';` : `${secret}=S…`} npm run blast -- ${command}`.split(' ').flatMap((word) => [el('span', {}, word), ' ']));
    return el('details', { open: !this.proposal && this.log.length < 2 }, el('summary', {}, 'How this lock is used'),
      el('ol', { class: 'manual' },
        el('li', {}, 'Make the lock the admin of your contract: when you deploy it, or later with its own function for that. The address of the lock is ', el('code', {}, gate)),
        el('li', {}, `The developer (${short(admin)}) proposes new code. If something breaks, nothing is proposed.`,
          run('PROPOSER_SECRET', `propose ${gate} ${contract} --code <fingerprint> --json report.json`)),
        el('li', {}, `Each witness (${short(witnessA)} and ${short(witnessB)}) repeats the test on another computer, with the report of the developer.`,
          run('WITNESS_SECRET', `witness ${gate} --plan report.json`)),
        el('li', {}, 'You read what is proposed, and press the button.')));
  }
}
