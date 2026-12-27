import type { Book } from '@blast-radius/guard';
import { Refused, SoftwareBoard, type Board } from '@blast-radius/lock';
import { DrawnBoard, OtherBoard, type Desk, type DeskUser, type Press } from './desk.js';
import { el } from './dom.js';
import { board as drawBoard, lane } from './guard-drawings.js';
import { paysStranger, PracticeProject, type Change } from './practice-project.js';
import { onStellar, Room, WHEN, type Stamp } from './room.js';
import { canUseBoard } from './serial-board.js';

/** Where the person clicked: at the board, at the thief's buttons, or at a pull request. The answer appears right there. */
type Place = 'desk' | 'thief' | number;

const nameOf = ({ step }: Change) => `${step.from}-${step.to}`;

/** The button keeps strangers out, but it can't judge a change. Better to learn that here than in a real project. */
const readFirst = ({ number, title }: Change): Stamp => ({
  title: 'Read before you press',
  text: `#${number} is called "${title}", but it sends money to the stranger. The board can't read code. It signs what you press for. Here it is only play.`,
});

/** The gate, ready to try. The page only plays GitHub here. The signatures and the approval book on Stellar are real. */
export class PracticeRoom extends Room implements DeskUser {
  private shop = new PracticeProject();
  private board: Board = this.drawnBoard();
  private book: Book | null = null;
  private readonly presses = new Map<string, Press>();
  private place: Place = 'desk';
  /** The person wants the drawing, although a real board is here. */
  private drawing = false;

  constructor(root: HTMLElement, desk: Desk) {
    super(root, desk);
    desk.join(this);
    this.boardChanged();
  }

  private get closed(): Change[] {
    return this.shop.waiting.filter((change) => !this.presses.has(nameOf(change)));
  }

  /** A real board on the desk beats a drawing. So nobody has to tell the page that it is there. */
  boardChanged(): void {
    const { dabao, link } = this.desk;
    if (dabao && link === 'ready' && dabao !== this.board && !this.drawing) {
      if (this.board instanceof DrawnBoard && this.board.waits) return this.board.waits.swap(Promise.resolve(dabao));
      if (!this.busy && this.presses.size === 0 && this.shop.landed.length === 0) {
        this.renew(dabao);
        this.openBook().then(() => this.draw(), () => {}); // now, so that the first press does not have to wait
      }
    }
    this.draw();
  }

  /** With one closed gate, a press is as good as a click. The board then waits for the press that counts. */
  boardPressed(): boolean {
    const [only, ...others] = this.closed;
    if (this.busy || !only || this.board !== this.desk.dabao || !this.inView) return false;
    this.place = 'desk';
    if (others.length > 0) this.askWhich(others.length + 1);
    else this.ask(only);
    return true;
  }

  private drawnBoard(): DrawnBoard {
    return new DrawnBoard(this.desk.practiceBoard(), () => this.draw());
  }

  private at(place: Place, what: string, job: () => Promise<void>): void {
    if (this.busy) return;
    this.place = place;
    void this.act(what, job);
  }

  private async openBook(): Promise<Book> {
    const { board } = this;
    const book = await this.desk.openBook(board);
    if (this.board === board) this.book = book;
    return book;
  }

  /** The same, for somebody who is waiting for it. */
  private async openedBook(): Promise<Book> {
    if (!this.book) this.say("Opening your approval book on Stellar. This takes about ten seconds, but only once. Don't press yet.");
    return this.openBook();
  }

  /** A new shop, because its guard obeys only one board. */
  private renew(board: Board): void {
    if (board !== this.board) this.book = null;
    this.board = board;
    this.shop = new PracticeProject();
    this.presses.clear();
  }

  private startOver(board = this.board): void {
    this.renew(board);
    this.stamp = this.problem = null;
    this.place = 'desk';
    this.draw();
  }

  private useDabao(): void {
    this.drawing = false;
    // The browser shows its device list only right after a click, so this comes before everything else.
    const board = this.desk.connect();
    if (this.board instanceof DrawnBoard && this.board.waits) return this.board.waits.swap(board);
    this.at('desk', 'Choose the board in the list of your browser…', async () => {
      this.startOver(await board);
      await this.openedBook();
    });
  }

  private useDrawing(): void {
    this.drawing = true;
    this.startOver(this.drawnBoard());
  }

  private ask({ number }: Change): void {
    const board = this.board instanceof DrawnBoard ? Promise.resolve(this.board) : this.desk.connect();
    this.at(number, 'One moment…', async () => {
      const chosen = await board;
      if (chosen !== this.board) this.renew(chosen);
      for (;;) {
        const change = this.shop.waiting.find((one) => one.number === number)!;
        try {
          this.presses.set(nameOf(change), await this.desk.press(await this.openedBook(), this.board, change.step, `#${number}`, (text) => this.say(text)));
          if (paysStranger(change)) this.stamp = readFirst(change);
          return;
        } catch (error) {
          if (!(error instanceof OtherBoard)) throw error;
          this.say('Choose the board in the list of your browser…');
          this.renew(await error.board);
        }
      }
    });
  }

  /** Like GitHub with our rule: a change gets in only when the approval book knows a press for exactly this step. */
  private merge(change: Change, place: Place): void {
    this.at(place, 'GitHub looks into the approval book…', async () => {
      const pressed = this.presses.has(nameOf(change)) || (this.book !== null && (await this.book.approvals([change.step]))[0] !== null);
      if (!pressed) throw new Refused(null, `The password is right, but nobody pressed the button for this change. GitHub keeps #${change.number} closed.`);
      this.shop.merge(change.number);
    });
  }

  // ---------------------------------------------------------------- the thief

  private signElsewhere(change: Change): void {
    this.at('thief', 'The thief signs with another board…', async () => {
      await this.desk.press(await this.openedBook(), new SoftwareBoard(), change.step, `#${change.number}`, (text) => this.say(text));
    });
  }

  private sneakInto(change: Change): void {
    this.at('thief', 'Adding a commit…', async () => {
      this.shop.sneakInto(change.number);
      this.stamp = { title: 'Closed again', text: `#${change.number} got one more commit after your press. That is not the change that you approved, so it needs a new press.` };
    });
  }

  private takeOver(): void {
    this.at('thief', 'Switching the guard off…', async () => {
      this.shop.takeOver();
      this.stamp = {
        title: 'The thief is in', text: 'GitHub lets an owner switch the guard off, so a thief with the whole account can do that too. '
          + "But nobody can fake your press: the red mark below stays, and the lock on Stellar stays closed.",
      };
    });
  }

  // ---------------------------------------------------------------- drawing

  protected content(): (Node | null)[] {
    const { waiting, landed } = this.shop;
    const [open, closed] = [waiting.find((change) => this.presses.has(nameOf(change))), waiting.findLast((change) => !this.presses.has(nameOf(change)))];
    return [
      el('div', { class: 'gate-head' }, el('h3', {}, waiting.length > 0 ? 'Waiting at the gate' : 'Nothing is waiting at the gate.'), this.drawDesk()),
      this.place === 'desk' ? this.drawStatus() : null,
      waiting.length > 0 ? el('ul', { class: 'lanes' }, ...waiting.map((change) => this.drawChange(change))) : null,
      this.place === 'thief' ? null : this.drawStamp(),
      waiting.length > 0 || (this.place === 'thief' && this.stamp) ? el('div', { class: 'thief' },
        ...(waiting.length > 0 ? this.drawAttempts(open, closed) : []),
        this.place === 'thief' ? this.drawStatus() : null,
        this.place === 'thief' ? this.drawStamp() : null) : null,
      landed.length > 0 ? el('h3', {}, 'Already in your shop') : null,
      landed.length > 0 ? el('ul', { class: 'mainline' }, ...landed.map((change) => this.drawLanded(change))) : null,
      el('p', { class: 'row fine' }, 'This page plays the part of GitHub here. The signatures and the approval book are real.',
        this.book ? onStellar('contract', this.book.id, 'See your book on Stellar') : null,
        landed.length > 0 || this.presses.size > 0 ? this.button('try-again', 'Start over', () => this.startOver()) : null),
    ];
  }

  private drawAttempts(open: Change | undefined, closed: Change | undefined): Node[] {
    return [
      el('h3', {}, 'Now be the thief.'),
      el('p', {}, 'You have the password of the owner, but not the board. Try to get something in.'),
      el('div', { class: 'row' },
        closed ? this.button('try-merge', `Merge #${closed.number} with the password`, () => this.merge(closed, 'thief')) : null,
        closed ? this.button('try-board', 'Sign with another board', () => this.signElsewhere(closed)) : null,
        open ? this.button('try-sneak', `Sneak a commit into #${open.number}`, () => this.sneakInto(open)) : null,
        this.button('try-all', 'Steal the whole account', () => this.takeOver())),
    ];
  }

  private drawDesk(): HTMLElement {
    if (!(this.board instanceof DrawnBoard)) {
      const { link, trouble } = this.desk;
      return el('p', { class: 'row' },
        el('b', {}, link === 'ready' ? '✓ Your real Dabao is connected. Only it opens this gate.' : link === 'silent' ? trouble : 'Your Dabao is unplugged. Plug it in, and it goes on.'),
        this.button('try-practice', 'Use a drawn board', () => this.useDrawing()));
    }
    if (canUseBoard) return this.button('try-dabao', 'Use my real Dabao', () => this.useDabao());
    return el('span', {}, 'With a real Dabao, use Chrome or Edge on a computer.');
  }

  private drawChange(change: Change): HTMLElement {
    const files = [...new Set(change.lines.map(({ file }) => file))];
    return el('li', { class: 'lane', 'data-state': this.presses.has(nameOf(change)) ? 'open' : 'locked' },
      lane(`#${change.number}`, 'main'),
      el('div', { class: 'lane-text' }, el('b', {}, change.title), el('span', {}, `by ${change.author}`),
        ...files.map((file) => el('div', { class: 'diff' }, el('span', {}, file),
          ...change.lines.filter((line) => line.file === file).map(({ sign, text }) => el('code', { 'data-sign': sign }, `${sign} ${text}`))))),
      el('div', { class: 'lane-action' }, ...this.drawAction(change)));
  }

  private drawAction(change: Change): (Node | null)[] {
    const press = this.presses.get(nameOf(change));
    const here = this.place === change.number;
    if (here && this.busy) return this.drawWaiting(change);
    if (press) {
      return [el('b', {}, `✓ Pressed on ${WHEN.format(press.at)}`), onStellar('tx', press.tx, 'See the transaction'),
        this.button(`try-merge-${change.number}`, 'Merge it', () => this.merge(change, change.number), 'press')];
    }
    return [here && this.problem ? el('span', { role: 'alert' }, this.problem) : null,
      this.button(`try-press-${change.number}`, 'Approve with the button', () => this.ask(change), 'press')];
  }

  private drawWaiting({ number }: Change): (Node | null)[] {
    if (!(this.board instanceof DrawnBoard) || !this.board.waits) {
      return [this.desk.question ? drawBoard(null, '') : null, el('b', { role: 'status' }, this.busy)];
    }
    const { press, leave } = this.board.waits;
    const label = `Click PROG in this drawing to approve #${number}.`;
    const button = (id: string, text: string, onclick: () => void) => el('button', { type: 'button', id, onclick }, text);
    return [drawBoard(press, label), el('b', { role: 'status' }, label), button('try-leave', "Don't press", leave),
      canUseBoard ? button('try-swap', 'Use my real Dabao', () => this.useDabao()) : null];
  }

  private drawLanded(change: Change): HTMLElement {
    const press = this.presses.get(nameOf(change));
    return el('li', { 'data-mark': press ? 'pressed' : 'missing' },
      el('span', { class: 'sign' }, press ? '✓ Pressed' : '✕ No press'),
      el('span', {}, `${change.title}, by ${change.author}`),
      press ? el('span', { class: 'why' }, `You pressed on ${WHEN.format(press.at)}.`, onStellar('tx', press.tx, 'See the transaction'))
        : el('span', { class: 'why' }, 'This got in without the button.'));
  }
}
