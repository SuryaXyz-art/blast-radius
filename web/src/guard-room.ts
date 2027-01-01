import { Keypair } from '@stellar/stellar-sdk';
import {
  Book, GitHub, GUARD_PATH, markHistory, projectName, RULE, TooManyQuestions, TRIGGERS, warnings, workflowFile,
  type Approval, type Change, type Commit, type Mark, type Project, type Step,
} from '@blast-radius/guard';
import program from '@blast-radius/guard/owner-button.mjs?raw';
import { hex } from '@blast-radius/lock';
import type { Desk, DeskUser } from './desk.js';
import { el, explain } from './dom.js';
import { lane } from './guard-drawings.js';
import { keepSeen, lastSeen } from './last-seen.js';
import { LiveRoom } from './live-room.js';
import { link, onStellar, WHEN, type Stamp } from './room.js';
import { canUseBoard } from './serial-board.js';

const MARK: Record<Mark, string> = { pressed: '✓ Pressed', same: '= Same files', missing: '✕ No press', unclear: '– No press' };

const nameOf = ({ from, to }: Step) => `${from}-${to}`;
const quoted = ({ title }: Commit) => `"${title}"`;

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

/** The gate in front of a GitHub project. It reads GitHub without a login, and writes approvals to Stellar only. */
export class GuardRoom extends LiveRoom implements DeskUser {
  private readonly github = new GitHub();
  private project: Project | null = null;
  private book: Book | null = null;
  /** Key of the only board that can write in the book. */
  private boardKey = '';
  /** Something is wrong with the guard itself. It stays on the screen until it is right again, or the owner explains it. */
  private alarm: Stamp | null = null;
  private approvals = new Map<string, Approval>();
  private receipts = new Map<string, string>();
  private copied = false;
  /** Set while the list is an old one, because GitHub answers no more questions in this hour. */
  private seenAt: Date | null = null;

  constructor(root: HTMLElement, desk: Desk) {
    super(root, desk);
    desk.join(this);
  }

  boardChanged(): void {
    if (this.project) this.draw();
  }

  /** With one closed gate, a press is as good as a click. The board then waits for the press that counts. */
  boardPressed(): boolean {
    const [only, ...others] = this.asks;
    if (this.busy || !only || this.practising || !this.inView) return false;
    if (others.length > 0) this.askWhich(others.length + 1);
    else this.approve(only.step, only.what, true);
    return true;
  }

  /** Everything that a press could be for: closed gates, and the first press of a new guard. */
  private get asks(): { step: Step; what: string }[] {
    const gates = this.locked.map(({ step, number }) => ({ step, what: `#${number}` }));
    const newest = this.project?.guard ? this.project.done[0] : undefined;
    return newest && this.marksOf(this.project!)[0] === 'unclear' ? [...gates, { step: newest.step, what: quoted(newest) }] : gates;
  }

  /** What only a press can let in now. */
  private get locked(): Change[] {
    if (!this.project?.guard) return [];
    return this.project.waiting.filter(({ step, behind }) => !behind && !this.approvals.has(nameOf(step)));
  }

  /** Is this the book of the practice board in this browser? */
  private get practising(): boolean {
    return this.book !== null && this.desk.isPractice(this.boardKey);
  }

  show(name: string): void {
    void this.act('Asking GitHub…', async () => {
      if (this.project?.name.toLowerCase() !== projectName(name).toLowerCase()) this.forget();
      const { project, at, missed } = await this.load(name);
      this.say('Asking Stellar who pressed…');
      await this.take(project);
      this.seenAt = at;
      this.missed = missed;
      this.plan();
    });
  }

  /** A press needs Stellar, but not GitHub. So when GitHub says no for an hour, the last list is better than none. */
  private async load(name: string): Promise<{ project: Project; at: Date | null; missed: string }> {
    try {
      const project = await this.github.project(name);
      keepSeen(project);
      return { project, at: null, missed: '' };
    } catch (error) {
      const seen = error instanceof TooManyQuestions ? lastSeen(projectName(name)) : null;
      if (!seen) throw error;
      return { ...seen, missed: explain(error) };
    }
  }

  private forget(): void {
    this.project = this.book = this.alarm = this.seenAt = null;
    this.approvals.clear();
  }

  private async take(project: Project): Promise<void> {
    await this.findBook(project);
    await this.lookUp(project);
    this.project = project;
  }

  protected get pause(): number {
    return this.github.pause;
  }

  protected get open(): number {
    return this.asks.length;
  }

  protected async look(thorough: boolean): Promise<boolean> {
    const { project } = this;
    if (!project) return false;
    const presses = this.approvals.size;
    const now = await this.github.refresh(project, thorough || !project.guard);
    if (this.busy || this.project !== project) return false;
    keepSeen(now);
    const old = this.seenAt !== null;
    this.seenAt = null;
    if (now === project) {
      await this.lookUp(project); // the owner may have pressed on another computer
      return old || this.approvals.size > presses;
    }
    const before = this.alarm?.text;
    await this.take(now);
    if (this.alarm && this.alarm.text !== before) this.notify(`Careful with ${now.name}`, this.alarm.text);
    this.tellNews(project, now);
    return true;
  }

  /** What the owner should hear at once, even when another window is in front. */
  private tellNews(before: Project, now: Project): void {
    if (!now.guard) return;
    if (before.enforced && !now.enforced) this.notify(`GitHub does not obey the guard of ${now.name} any more`, 'The rule is gone, or somebody switched it off.');
    const marks = this.marksOf(now);
    now.done.forEach(({ sha, title, author }, i) => {
      if (marks[i] !== 'missing' || before.done.some((commit) => commit.sha === sha)) return;
      this.notify(`This got into ${now.name} without your press`, `${title}, by ${author}`);
    });
    for (const { number, sha, title, author } of this.locked) {
      const old = before.waiting.find((change) => change.number === number);
      if (old?.sha === sha) continue;
      this.notify(old ? `#${number} was changed` : `${author} wants to change ${now.name}`,
        `${title}\n${old ? 'An old press does not count for it any more.' : 'Read it, then press the button.'}`);
    }
  }

  /** A guard that changes its book is the first thing a thief would try. So the book that was seen first counts. */
  private async findBook({ id, name, branch, guard }: Project): Promise<void> {
    const { memory } = this.desk;
    const address = memory.known[id]?.book ?? guard?.book;
    if (!address) return; // a project without a guard keeps the book that was just opened for it
    const careful = (text: string): Stamp => ({ title: 'Careful', text });
    const mine = (label: string) => ({ label, run: () => { delete memory.known[id]; this.forget(); this.show(name); } });
    this.book = new Book(this.desk.sender, address);
    // This comes before the first question to Stellar. When testnet was wiped, the old book is gone, and the owner needs a way out.
    this.alarm = !guard ? { ...careful('This project had a guard, and now it is gone. If you did not take it out, somebody else did. You can put it back below.'), action: mine('I took it out myself') }
      : address !== guard.book ? { ...careful('The guard of this project now names another approval book. If you did not change that, somebody else did. This list still uses the old book.'), action: mine('I changed it myself') }
      : null;
    this.boardKey = hex(await this.book.board());
    if (!guard || this.alarm) return;
    if (this.boardKey !== guard.board) {
      this.alarm = careful('The guard names a board that does not belong to its approval book.');
    } else if (guard.text.replaceAll('\r\n', '\n').trimEnd() !== workflowFile(program, { book: guard.book, board: guard.board, branch }).trimEnd()) {
      this.alarm = careful('The guard file of this project is not the original one. It may be older, or somebody changed it. Read it before you trust it.');
    }
    memory.known[id] ??= { book: guard.book, pressed: false };
  }

  private async lookUp({ id, waiting, done }: Project): Promise<void> {
    if (!this.book) return;
    const steps = [...waiting, ...done].map(({ step }) => step);
    const found = await this.book.approvals(steps);
    steps.forEach((step, i) => { if (found[i]) this.approvals.set(nameOf(step), found[i]!); });
    const known = this.desk.memory.known[id];
    if (known && this.approvals.size > 0) known.pressed = true;
  }

  private approve(step: Step, what: string, useDabao: boolean): void {
    const [board, first] = [this.desk.choose(useDabao), useDabao && this.desk.link !== 'ready'];
    void this.act(first ? 'Choose the board in the list of your browser…' : 'Asking the board…', async () => {
      const { tx, ...approval } = await this.desk.press(this.book!, await board, step, what, (text) => this.say(text));
      this.receipts.set(nameOf(step), tx);
      // Another server of Stellar may need a few seconds to notice it.
      this.approvals.set(nameOf(step), approval);
      await this.lookUp(this.project!);
    });
  }

  private openBook(useDabao: boolean): void {
    const board = this.desk.choose(useDabao);
    void this.act(useDabao ? 'Choose the board in the list of your browser…' : 'Opening your approval book…', async () => {
      const ready = await board;
      this.say('Opening your approval book…');
      this.book = await this.desk.openBook(ready);
      this.boardKey = hex(await ready.publicKey());
    });
  }

  private marksOf({ id, done }: Project): Mark[] {
    return markHistory(done, (step) => this.approvals.has(nameOf(step)), this.desk.memory.known[id]?.pressed);
  }

  // ---------------------------------------------------------------- drawing

  protected content(): (Node | null)[] {
    return [this.drawStatus(), this.drawStamp(), this.drawStamp(this.alarm), ...(this.project ? this.drawProject(this.project) : [])];
  }

  private drawProject(project: Project): (Node | null)[] {
    const { waiting, done, guard } = project;
    if (!guard) return this.drawSetup(project);
    const mine = this.practising;
    const marks = this.marksOf(project);
    const [locked] = this.locked;
    return [
      project.enforced ? null : this.drawRule(project),
      this.seenAt ? el('p', { class: 'more' }, el('b', {}, `This list is from ${WHEN.format(this.seenAt)}.`),
        ' GitHub answers no more questions in this hour. You can still press: it counts for exactly the version in this list, not for a newer one.') : null,
      el('h3', {}, waiting.length === 0 ? 'Nothing is waiting at the gate.' : 'Waiting at the gate'),
      waiting.length > 0 ? el('ul', { class: 'lanes' }, ...waiting.map((change) => this.drawChange(change, mine))) : null,
      locked ? el('p', { class: 'more' }, 'No owner-button line on GitHub? Write ', el('code', {}, '/pressed'), ' under the pull request, and ',
        link(`${project.url}/settings/actions`, 'let the guard start by itself'), ': under Policies, allow ', el('code', {}, TRIGGERS.join(', ')), ' for ', el('code', {}, GUARD_PATH), '.') : null,
      project.more ? el('p', { class: 'more' }, `These are the newest ${waiting.length}. `,
        link(`${project.url}/pulls`, 'See all on GitHub')) : null,
      locked && !mine
        ? el('p', { class: 'row' }, this.button('cheat', "Try it with a stranger's board", () => this.approve(locked.step, `#${locked.number}`, false)),
          el('span', {}, 'This makes a real signature with another key. See what Stellar says.')) : null,
      el('h3', {}, `Already in ${project.branch}`),
      el('ul', { class: 'mainline' }, ...done.map((commit, i) => this.drawCommit(commit, marks[i]!, mine, i === 0))),
      el('p', { class: 'row' }, this.button('again', 'Look again', () => this.show(project.name)),
        onStellar('contract', this.book!.id, 'See the approval book on Stellar')),
      this.drawLive(),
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
      link(`${project.url}/settings/rules`, 'Open the rules on GitHub'),
      el('span', {}, 'There, choose New ruleset, then Import a ruleset, and take the saved file.'));
  }

  /** GitHub blocks the trigger for pull requests in public projects, until the owner allows it for this one file. */
  private drawTriggers(project: Project): Node[] {
    const names = TRIGGERS.flatMap((name, i) => [i === 0 ? '' : i === TRIGGERS.length - 1 ? ' and ' : ', ', el('code', {}, name)]);
    return [
      el('p', {}, 'In public projects, GitHub does not start a check like this one for new pull requests until you allow it. Without this step the gate stays closed, but the guard notices a pull request late, or when somebody writes ', el('code', {}, '/pressed'), ' under it.'),
      el('p', { class: 'row' }, link(`${project.url}/settings/actions`, 'Open the Actions settings on GitHub'), el('span', {}, 'On the left, under Actions, choose Policies. Make a new policy and set it to Active.')),
      el('p', {}, 'Target only the workflow file ', el('code', {}, GUARD_PATH), '. Then restrict the events, and allow exactly these: ', ...names, '.'),
    ];
  }

  /** The button for one approval, or a note when this browser can't reach a board. */
  private drawPress(step: Step, what: string, mine: boolean): HTMLElement {
    const label = 'Approve with the button';
    if (mine) return this.button(`press-${nameOf(step)}`, `${label} (practice)`, () => this.approve(step, what, false), 'press');
    if (canUseBoard) return this.button(`press-${nameOf(step)}`, label, () => this.approve(step, what, true), 'press');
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
        el('span', {}, `by ${change.author}, ${files(change.files.length)}, +${added} −${removed} `, link(change.readUrl, 'Read the change')),
        ...(approval ? [] : warnings(change.files).map((text) => el('span', { class: 'warning' }, `! ${text}`)))),
      el('div', { class: 'lane-action' },
        approval ? el('b', {}, `✓ Pressed on ${WHEN.format(approval.at)}`) : null,
        approval ? el('span', {}, 'GitHub notices it by itself. To speed that up, write ', el('code', {}, '/pressed'), ' under the ',
          link(change.url, 'pull request'), '.') : null,
        receipt ? onStellar('tx', receipt, 'See the transaction') : null,
        state === 'behind' ? el('span', {}, 'The main branch has moved on. Press "Update branch" on GitHub first.') : null,
        state === 'locked' ? this.drawPress(change.step, `#${change.number}`, mine) : null));
  }

  private drawCommit(commit: Commit, mark: Mark, mine: boolean, newest: boolean): HTMLElement {
    const approval = this.approvals.get(nameOf(commit.step));
    return el('li', { 'data-mark': mark },
      el('span', { class: 'sign' }, MARK[mark]),
      el('span', {}, link(commit.url, commit.title), ` by ${commit.author}`),
      el('span', { class: 'why' },
        approval ? `The owner pressed on ${WHEN.format(approval.at)}.`
          : mark === 'same' ? 'No file changed.'
          : mark === 'missing' ? 'This got in without the button. '
          : newest ? 'Press once to start. From then on, every change needs its own press. ' : 'Probably older than the guard.',
        mark === 'missing' || (mark === 'unclear' && newest) ? this.drawPress(commit.step, quoted(commit), mine) : null));
  }

  private drawSetup(project: Project): Node[] {
    const { book } = this;
    const step = (n: number, title: string, ready: boolean, ...content: (Node | string | null)[]) =>
      el('li', { 'data-ready': ready }, el('h4', {}, `${n}. ${title}`), ready ? el('div', {}, ...content) : null);
    const text = book ? workflowFile(program, { book: book.id, board: this.boardKey, branch: project.branch }) : '';
    return [
      el('h3', {}, `${project.name} has no guard ${this.alarm ? 'any more' : 'yet'}.`),
      el('p', {}, project.waiting.length === 0 ? 'Set it up in about five minutes:'
        : `${project.waiting.length === 1 ? 'One pull request' : `${project.more ? 'More than ' : ''}${project.waiting.length} pull requests`} could get in without you. Set the guard up in about five minutes:`),
      el('ol', { class: 'setup' },
        step(1, 'Open your approval book', true,
          book ? el('p', {}, 'Your book is on Stellar: ', onStellar('contract', book.id, book.id))
            : el('p', { class: 'row' },
              canUseBoard ? this.button('book-dabao', 'With my Dabao', () => this.openBook(true), 'press') : null,
              this.button('book-practice', 'With a practice board', () => this.openBook(false)),
              el('span', {}, 'Only this board can ever write in the book.'))),
        step(2, 'Put the guard into the project', book !== null,
          el('p', { class: 'row' }, this.button('copy', this.copied ? 'Copied' : 'Copy the file', () => void this.copy(text), 'press'),
            link(`${project.url}/new/${encodeURIComponent(project.branch)}?filename=${GUARD_PATH}`, 'Open GitHub, paste it and commit')),
          el('details', {}, el('summary', {}, `Read ${GUARD_PATH}`), el('pre', {}, text))),
        step(3, 'Make GitHub obey it', book !== null, this.drawRuleLinks(project)),
        step(4, 'Let the guard start by itself', book !== null, ...this.drawTriggers(project)),
        step(5, 'Press for the first time', book !== null,
          el('p', { class: 'row' }, this.button('again', 'Look again', () => this.show(project.name)),
            el('span', {}, 'This page notices by itself when you are done on GitHub. The guard is the first change that needs your press.')))),
      this.drawLive(),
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
