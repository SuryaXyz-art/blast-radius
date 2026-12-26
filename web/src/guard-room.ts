import { Keypair } from '@stellar/stellar-sdk';
import { BlastError, TESTNET } from '@blast-radius/engine';
import {
  Book, GitHub, GUARD_PATH, markHistory, RULE, warnings, workflowFile,
  type Approval, type Change, type Commit, type Mark, type Project, type Step,
} from '@blast-radius/guard';
import program from '@blast-radius/guard/owner-button.mjs?raw';
import { fund, hex, Refused, Sender, SoftwareBoard, type Board } from '@blast-radius/lock';
import { el, explain } from './dom.js';
import { lane } from './lane.js';
import { canUseBoard, DabaoBoard, PRESS } from './serial-board.js';

const SAVED = 'blast-radius-guard';
const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const MARK: Record<Mark, string> = { pressed: '✓ Pressed', same: '= Same files', missing: '✕ No press', unclear: '– No press' };

/** What this browser remembers. The keys are for testnet only: one pays the fees, one is the practice board. */
interface Memory {
  payer: string;
  practice: string;
  /** Approval book of each board that was used here. */
  books: Record<string, string>;
  /** The book that each project had when it was seen first, and whether anybody ever pressed for it. */
  known: Record<string, { book: string; pressed: boolean }>;
}

const nameOf = ({ from, to }: Step) => `${from}-${to}`;
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

/** The gate in front of a GitHub project. It reads GitHub without a login, and writes approvals to Stellar only. */
export class GuardRoom {
  private readonly sender = new Sender(TESTNET);
  private readonly github = new GitHub();
  private readonly memory: Memory = remember();
  private project: Project | null = null;
  private book: Book | null = null;
  private dabao: DabaoBoard | null = null;
  private approvals = new Map<string, Approval>();
  private receipts = new Map<string, string>();
  private paid: Promise<Keypair> | null = null;
  private busy: string | null = null;
  private stamp: { title: string; text: string; action?: { label: string; run: () => void } } | null = null;
  private problem: string | null = null;
  private copied = false;

  constructor(private readonly root: HTMLElement) {}

  /** Is this the book of the practice board in this browser? */
  private get practising(): boolean {
    const { practice, books } = this.memory;
    return practice !== '' && this.book !== null && books[hex(Keypair.fromSecret(practice).rawPublicKey())] === this.book.id;
  }

  show(name: string): void {
    void this.act('Asking GitHub…', async () => {
      this.project = null;
      this.approvals.clear();
      const project = await this.github.project(name);
      this.say('Asking Stellar who pressed…');
      await this.findBook(project);
      await this.lookUp(project);
      this.project = project;
    });
  }

  /** A guard that changes its book is the first thing a thief would try. So the book that was seen first counts. */
  private async findBook({ id, name, branch, guard }: Project): Promise<void> {
    const first = this.memory.known[id]?.book;
    this.book = guard ? new Book(this.sender, first ?? guard.book) : null;
    if (!guard && first) this.stamp = { title: 'Careful', text: 'This project had a guard, and now it is gone. If you did not take it out, somebody else did.' };
    if (!this.book || !guard) return;
    if (first && first !== guard.book) {
      this.stamp = {
        title: 'Careful', text: 'The guard of this project now names another approval book. If you did not change that, somebody else did. This list still uses the old book.',
        action: { label: 'I changed it myself', run: () => { delete this.memory.known[id]; this.show(name); } },
      };
    } else if (hex(await this.book.board()) !== guard.board) {
      this.stamp = { title: 'Careful', text: 'The guard names a board that does not belong to its approval book.' };
    } else if (guard.text.replaceAll('\r\n', '\n').trimEnd() !== workflowFile(program, { book: guard.book, board: guard.board, branch }).trimEnd()) {
      this.stamp = { title: 'Careful', text: 'The guard file of this project is not the original one. It may be older, or somebody changed it. Read it before you trust it.' };
    }
    this.memory.known[id] ??= { book: guard.book, pressed: false };
  }

  private async lookUp({ id, waiting, done }: Project): Promise<void> {
    if (!this.book) return;
    const steps = [...waiting, ...done].map(({ step }) => step);
    const found = await this.book.approvals(steps);
    steps.forEach((step, i) => { if (found[i]) this.approvals.set(nameOf(step), found[i]!); });
    const known = this.memory.known[id];
    if (known && this.approvals.size > 0) known.pressed = true;
  }

  private approve(step: Step, useDabao: boolean): void {
    // The browser only shows its device list right after a click, so this comes before everything else.
    const board: Promise<Board> = useDabao ? this.connect() : Promise.resolve(this.practiceBoard());
    void this.act(useDabao && !this.dabao ? 'Choose the board in the list of your browser…' : 'Asking the board…', async () => {
      const [book, ready] = [this.book!, await board];
      if (useDabao && hex(await ready.publicKey()) !== hex(await book.board())) {
        throw new Refused(null, 'This Dabao is not the board of this project. A press on it would not count.');
      }
      this.say('Asking the board…');
      const payer = this.payer();
      payer.catch(() => {});
      const signature = await ready.sign(book.digest(step)).catch((error) => {
        this.dabao = null; // the next click starts with the device list again
        throw error;
      });
      this.say('Writing the approval on Stellar…');
      const { hash } = await book.approve(await payer, step, signature);
      this.receipts.set(nameOf(step), hash);
      // Another server of Stellar may need a few seconds to notice it.
      this.approvals.set(nameOf(step), { at: new Date(), signature });
      await this.lookUp(this.project!);
    });
  }

  /** One board has one book, for all projects of its owner. */
  private openBook(useDabao: boolean): void {
    const board: Promise<Board> = useDabao ? this.connect() : Promise.resolve(this.practiceBoard());
    void this.act(useDabao ? 'Choose the board in the list of your browser…' : 'Opening your approval book…', async () => {
      const key = await (await board).publicKey();
      this.say('Opening your approval book…');
      const known = this.memory.books[hex(key)];
      const old = known ? new Book(this.sender, known) : null;
      const usable = old !== null && await old.board().then(() => true, (error) => { if (error instanceof BlastError && error.code === 'NOT_FOUND') return false; throw error; });
      this.book = usable ? old : (await Book.create(this.sender, await this.payer(), key)).book;
      this.memory.books[hex(key)] = this.book.id;
    });
  }

  private async connect(): Promise<DabaoBoard> {
    return this.dabao ??= await DabaoBoard.connect((moment) => this.say(PRESS[moment]));
  }

  private practiceBoard(): SoftwareBoard {
    this.memory.practice ||= Keypair.random().secret();
    return new SoftwareBoard(Keypair.fromSecret(this.memory.practice));
  }

  /** An account with play money for the fees. It has no other power, because only the board can approve. */
  private payer(): Promise<Keypair> {
    this.memory.payer ||= Keypair.random().secret();
    const key = Keypair.fromSecret(this.memory.payer);
    this.paid ??= this.sender.api.getAccount(key.publicKey()).catch(() => fund(key.publicKey())).then(() => key);
    this.paid.catch(() => { this.paid = null; });
    return this.paid;
  }

  private async act(what: string, job: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = what;
    this.stamp = this.problem = null;
    this.draw();
    try {
      await job();
    } catch (error) {
      if (error instanceof Refused) this.stamp = { title: 'Refused', text: explain(error) };
      else this.problem = explain(error);
    }
    this.busy = null;
    localStorage.setItem(SAVED, JSON.stringify(this.memory));
    this.draw();
  }

  private say(what: string): void {
    this.busy = what;
    this.draw();
  }

  // ---------------------------------------------------------------- drawing

  private draw(): void {
    const focus = document.activeElement?.id;
    this.root.setAttribute('aria-busy', String(this.busy !== null));
    this.root.replaceChildren(...[
      el('p', { class: 'guard-status', role: 'status' }, this.busy ?? this.problem ?? ''),
      this.stamp ? el('p', { class: 'stamp', role: 'alert' }, el('b', {}, this.stamp.title), el('span', {}, this.stamp.text),
        this.stamp.action ? this.button('accept', this.stamp.action.label, this.stamp.action.run) : null) : null,
      ...(this.project ? this.drawProject(this.project) : []),
    ].filter((n) => n !== null));
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  private button(id: string, label: string, onclick: () => void, kind = ''): HTMLElement {
    return el('button', { type: 'button', id, class: kind, disabled: this.busy !== null, onclick }, label);
  }

  private drawProject(project: Project): (Node | null)[] {
    const { waiting, done, guard } = project;
    if (!guard) return this.drawSetup(project);
    const mine = this.practising;
    const marks = markHistory(done, (step) => this.approvals.has(nameOf(step)), this.memory.known[project.id]?.pressed);
    const locked = waiting.find(({ step, behind }) => !behind && !this.approvals.has(nameOf(step)));
    return [
      project.enforced ? null : this.drawRule(project),
      el('h3', {}, waiting.length === 0 ? 'Nothing is waiting at the gate.' : 'Waiting at the gate'),
      waiting.length > 0 ? el('ul', { class: 'lanes' }, ...waiting.map((change) => this.drawChange(change, mine))) : null,
      project.more ? el('p', { class: 'more' }, `These are the newest ${waiting.length}. `,
        el('a', { href: `${project.url}/pulls`, target: '_blank', rel: 'noopener' }, 'See all on GitHub')) : null,
      locked && !mine
        ? el('p', { class: 'row' }, this.button('cheat', "Try it with a stranger's board", () => this.approve(locked.step, false)),
          el('span', {}, 'This makes a real signature with another key. See what Stellar says.')) : null,
      el('h3', {}, `Already in ${project.branch}`),
      el('ul', { class: 'mainline' }, ...done.map((commit, i) => this.drawCommit(commit, marks[i]!, mine, i === 0))),
      el('p', { class: 'row' }, this.button('again', 'Look again', () => this.show(project.name)),
        el('a', { href: `https://stellar.expert/explorer/testnet/contract/${this.book!.id}`, target: '_blank', rel: 'noopener' }, 'See the approval book on Stellar')),
    ];
  }

  /** Without the rule on GitHub, the guard only watches. A thief with the owner's account would switch it off first. */
  private drawRule(project: Project): HTMLElement {
    return el('div', { class: 'unlocked', role: 'alert' },
      el('b', {}, 'GitHub does not obey the guard right now.'),
      el('span', {}, 'The rule is missing, or somebody switched it off. Until it is back, changes can get in without a press.'),
      this.drawRuleLinks(project));
  }

  private drawRuleLinks(project: Project): HTMLElement {
    return el('p', { class: 'row' },
      el('a', { href: `data:application/json,${encodeURIComponent(JSON.stringify(RULE, null, 2))}`, download: 'owner-button-rule.json' }, 'Save the rule'),
      el('a', { href: `${project.url}/settings/rules`, target: '_blank', rel: 'noopener' }, 'Open the rules on GitHub'),
      el('span', {}, 'There, choose New ruleset, then Import a ruleset, and take the saved file.'));
  }

  /** The button for one approval, or a note when this browser can't reach a board. */
  private drawPress(step: Step, mine: boolean, label: string): HTMLElement {
    if (mine) return this.button(`press-${nameOf(step)}`, `${label} (practice)`, () => this.approve(step, false), 'press');
    if (canUseBoard) return this.button(`press-${nameOf(step)}`, label, () => this.approve(step, true), 'press');
    return el('span', {}, 'To press, open this page in Chrome or Edge on a computer.');
  }

  private drawChange(change: Change, mine: boolean): HTMLElement {
    const approval = this.approvals.get(nameOf(change.step));
    const state = approval ? 'open' : change.behind ? 'behind' : 'locked';
    const [added, removed] = [change.files.reduce((n, f) => n + f.added, 0), change.files.reduce((n, f) => n + f.removed, 0)];
    const receipt = this.receipts.get(nameOf(change.step));
    return el('li', { class: 'lane', 'data-state': state },
      lane(`#${change.number}`, this.project!.branch),
      el('div', { class: 'lane-text' },
        el('b', {}, change.title),
        el('span', {}, `by ${change.author}, ${files(change.files.length)}, +${added} −${removed} `,
          el('a', { href: change.readUrl, target: '_blank', rel: 'noopener' }, 'Read the change')),
        ...(approval ? [] : warnings(change.files).map((text) => el('span', { class: 'warning' }, `! ${text}`)))),
      el('div', { class: 'lane-action' },
        approval ? el('b', {}, `✓ Pressed on ${WHEN.format(approval.at)}`) : null,
        approval ? el('span', {}, 'GitHub notices it by itself. To speed that up, write ', el('code', {}, '/pressed'), ' under the ',
          el('a', { href: change.url, target: '_blank', rel: 'noopener' }, 'pull request'), '.') : null,
        receipt ? el('a', { href: `https://stellar.expert/explorer/testnet/tx/${receipt}`, target: '_blank', rel: 'noopener' }, 'See the transaction') : null,
        state === 'behind' ? el('span', {}, 'The main branch has moved on. Press "Update branch" on GitHub first.') : null,
        state === 'locked' ? this.drawPress(change.step, mine, 'Ask for a press') : null));
  }

  private drawCommit(commit: Commit, mark: Mark, mine: boolean, newest: boolean): HTMLElement {
    const approval = this.approvals.get(nameOf(commit.step));
    return el('li', { 'data-mark': mark },
      el('span', { class: 'sign' }, MARK[mark]),
      el('span', {}, el('a', { href: commit.url, target: '_blank', rel: 'noopener' }, commit.title), ` by ${commit.author}`),
      el('span', { class: 'why' },
        approval ? `The owner pressed on ${WHEN.format(approval.at)}.`
          : mark === 'same' ? 'No file changed.'
          : mark === 'missing' ? 'This got in without the button. '
          : newest ? 'Press once to start. From then on, every change needs its own press. ' : 'Probably older than the guard.',
        mark === 'missing' || (mark === 'unclear' && newest) ? this.drawPress(commit.step, mine, 'Approve it now') : null));
  }

  private drawSetup(project: Project): Node[] {
    const { book } = this;
    const step = (n: number, title: string, ready: boolean, ...content: (Node | string | null)[]) =>
      el('li', { 'data-ready': ready }, el('h4', {}, `${n}. ${title}`), ready ? el('div', {}, ...content) : null);
    const board = book ? Object.entries(this.memory.books).find(([, id]) => id === book.id)![0] : '';
    const text = book ? workflowFile(program, { book: book.id, board, branch: project.branch }) : '';
    const open = (href: string, label: string) => el('a', { href, target: '_blank', rel: 'noopener' }, label);
    return [
      el('h3', {}, `${project.name} has no guard yet.`),
      el('p', {}, project.waiting.length === 0 ? 'Set it up in about five minutes:'
        : `${project.waiting.length === 1 ? 'One pull request' : `${project.more ? 'More than ' : ''}${project.waiting.length} pull requests`} could get in without you. Set the guard up in about five minutes:`),
      el('ol', { class: 'setup' },
        step(1, 'Open your approval book', true,
          book ? el('p', {}, 'Your book is on Stellar: ', open(`https://stellar.expert/explorer/testnet/contract/${book.id}`, book.id))
            : el('p', { class: 'row' },
              canUseBoard ? this.button('book-dabao', 'With my Dabao', () => this.openBook(true), 'press') : null,
              this.button('book-practice', 'With a practice board', () => this.openBook(false)),
              el('span', {}, 'Only this board can ever write in the book.'))),
        step(2, 'Put the guard into the project', book !== null,
          el('p', { class: 'row' }, this.button('copy', this.copied ? 'Copied' : 'Copy the file', () => void this.copy(text), 'press'),
            open(`${project.url}/new/${encodeURIComponent(project.branch)}?filename=${GUARD_PATH}`, 'Open GitHub, paste it and commit')),
          el('details', {}, el('summary', {}, `Read ${GUARD_PATH}`), el('pre', {}, text))),
        step(3, 'Make GitHub obey it', book !== null, this.drawRuleLinks(project)),
        step(4, 'Press for the first time', book !== null,
          el('p', { class: 'row' }, this.button('again', 'Look again', () => this.show(project.name)),
            el('span', {}, 'The guard itself is the first change that needs your press.')))),
    ];
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied = true;
    } catch {
      this.problem = 'Your browser did not allow copying. Open the file below and copy it by hand.';
    }
    this.draw();
  }
}

function remember(): Memory {
  const empty: Memory = { payer: '', practice: '', books: {}, known: {} };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(SAVED) ?? '{}') };
  } catch {
    return empty;
  }
}
