import { Keypair } from '@stellar/stellar-sdk';
import { BlastError, TESTNET } from '@blast-radius/engine';
import { Book, type Approval, type Step } from '@blast-radius/guard';
import { fund, hex, Refused, Sender, SoftwareBoard, type Board } from '@blast-radius/lock';
import { explain } from './dom.js';
import { canUseBoard, DabaoBoard, NOT_PRESSED, onPlug, PRESS } from './serial-board.js';

const SAVED = 'blast-radius-guard';
/** PROG cuts the USB link for about a second. A longer break is a cable. */
const LONGEST_PRESS = 3000;

/** What this browser remembers. The keys are for testnet only: one pays the fees, one is the practice board. */
interface Memory {
  payer: string;
  practice: string;
  /** Approval book of each board that was used here. */
  books: Record<string, string>;
  /** The book that each project had when it was seen first, and whether anybody ever pressed for it. */
  known: Record<string, { book: string; pressed: boolean }>;
  /** The contract that each approval lock had in its first proposal here. */
  locks: Record<string, string>;
}

export interface Press extends Approval { tx: string }

/** How the real board is doing. "none" means that this browser was never allowed to use one. */
export type Link = 'none' | 'ready' | 'silent' | 'away';

/** A part of the page that works with the board. */
export interface DeskUser {
  /** The board came or went, or it waits for its button. */
  boardChanged?(): void;
  /** Somebody pressed PROG although nothing was waiting. True when this part of the page knows what to do now. */
  boardPressed(): boolean;
}

/** What the owner has on the desk: the boards, the approval book of each board, and an account with play money for the fees. */
export class Desk {
  readonly sender = new Sender(TESTNET);
  readonly memory: Memory = remember();
  /** The real board, as soon as it has answered once. */
  dabao: DabaoBoard | null = null;
  link: Link = 'none';
  /** Why the board is silent, in words for the person. */
  trouble = '';
  /** What a press on the real button approves right now. */
  question: string | null = null;
  private readonly users: DeskUser[] = [];
  private paid: Promise<unknown> | null = null;
  private readonly books = new Map<string, Promise<Book>>();
  private chooseAgain = false;
  /** Runs from the moment when the USB link was cut. */
  private cut: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Another tab may learn something too. The last tab that saves must not forget it.
    globalThis.addEventListener?.('storage', ({ key }) => { if (key === SAVED) Object.assign(this.memory, remember()); });
    if (!canUseBoard) return;
    onPlug((here) => this.plug(here));
    void this.look();
  }

  join(user: DeskUser): void {
    this.users.push(user);
  }

  /** Call this first after a click, because the browser shows its device list only then. A board that is here already needs no list. */
  async connect(): Promise<DabaoBoard> {
    if (this.dabao && this.link === 'ready' && !this.chooseAgain) return this.dabao;
    return this.welcome(await DabaoBoard.choose());
  }

  /** The real board or the practice board. Call this first after a click, like `connect`. */
  choose(useDabao: boolean): Promise<Board> {
    return useDabao ? this.connect() : Promise.resolve(this.practiceBoard());
  }

  /** Looks for a board that this browser may use, without bothering anybody. */
  private async look(): Promise<void> {
    try {
      const found = await DabaoBoard.known();
      if (found) await this.welcome(found);
      else if (this.dabao) this.become('away');
    } catch (error) {
      this.trouble = explain(error);
      this.become('silent');
    }
  }

  private async welcome(board: DabaoBoard): Promise<DabaoBoard> {
    const same = this.dabao && hex(await this.dabao.publicKey()) === hex(await board.publicKey());
    if (same) this.dabao!.moveTo(board);
    else this.dabao = board;
    this.chooseAgain = false;
    this.become('ready');
    return this.dabao!;
  }

  private become(link: Link): void {
    this.link = link;
    this.tellAll();
  }

  private tellAll(): void {
    for (const user of this.users) user.boardChanged?.();
  }

  private plug(here: boolean): void {
    const pressed = this.cut !== null;
    if (this.cut) clearTimeout(this.cut);
    this.cut = null;
    if (this.dabao?.busy) return; // a press that was asked for: the board object finds its way back alone
    if (!here) {
      this.cut = setTimeout(() => {
        this.cut = null;
        this.become('away');
      }, LONGEST_PRESS);
      return;
    }
    void this.look().then(() => {
      // In a tab that nobody sees, nobody knows what they would press for.
      if (pressed && this.link === 'ready' && !document.hidden) this.users.some((user) => user.boardPressed());
    });
  }

  practiceBoard(): SoftwareBoard {
    this.memory.practice ||= Keypair.random().secret();
    return new SoftwareBoard(Keypair.fromSecret(this.memory.practice));
  }

  /** Is this the key of the practice board in this browser? */
  isPractice(key: string): boolean {
    return this.memory.practice !== '' && hex(Keypair.fromSecret(this.memory.practice).rawPublicKey()) === key;
  }

  /** The approval book of a board. One board needs only one, for all projects of its owner. */
  async openBook(board: Board): Promise<Book> {
    const key = await board.publicKey();
    const book = this.books.get(hex(key)) ?? this.findBook(key);
    this.books.set(hex(key), book);
    book.catch(() => this.books.delete(hex(key)));
    return book;
  }

  private async findBook(key: Uint8Array): Promise<Book> {
    const known = this.memory.books[hex(key)];
    const old = known ? new Book(this.sender, known) : null;
    const usable = old !== null && await old.board().then(() => true, (error) => {
      if (error instanceof BlastError && error.code === 'NOT_FOUND') return false;
      throw error;
    });
    const book = usable ? old : (await Book.create(this.sender, await this.payer(), key)).book;
    this.memory.books[hex(key)] = book.id;
    this.save();
    return book;
  }

  /**
   * Asks a board for its signature, and tells the person when to press. `what` names the thing that a press approves.
   * `only` is the key of the one board that counts. Stellar would refuse another one too, but only after a useless press.
   */
  async sign(board: Board, digest: Uint8Array, what: string, say: (text: string) => void, only?: Uint8Array): Promise<Uint8Array> {
    if (!(board instanceof DabaoBoard)) return board.sign(digest);
    if (board.busy) throw new Error('Your Dabao still waits for another press on this page.');
    if (only && hex(await board.publicKey()) !== hex(only)) {
      this.chooseAgain = true;
      throw new Refused(null, 'This is not the right Dabao. A press on it would not count here.');
    }
    board.tell = (moment) => {
      this.question = moment === 'press' ? what : null;
      say(PRESS[moment]);
      this.tellAll();
    };
    try {
      return await board.sign(digest);
    } catch (error) {
      void this.look(); // is it still there?
      throw error;
    } finally {
      this.question = null;
      this.tellAll();
    }
  }

  /** Asks the board to approve one step, and writes its approval into the book. */
  async press(book: Book, board: Board, step: Step, what: string, say: (text: string) => void): Promise<Press> {
    say('Asking the board…');
    const payer = this.payer();
    payer.catch(() => {});
    const signature = await this.sign(board, book.digest(step), what, say, await book.board());
    say('Writing the approval on Stellar…');
    const { hash: tx } = await book.approve(await payer, step, signature);
    return { at: new Date(), signature, tx };
  }

  save(): void {
    localStorage.setItem(SAVED, JSON.stringify(this.memory));
  }

  /**
   * An account with at least this much play money, in XLM, for the fees. It has no other power, because only the board
   * can approve. So a new account can take over when the old one is nearly empty.
   */
  payer(xlm = 10): Promise<Keypair> {
    const turn = (this.paid ?? Promise.resolve()).catch(() => {}).then(() => this.findPayer(BigInt(xlm) * 10_000_000n));
    this.paid = turn;
    return turn;
  }

  private async findPayer(needs: bigint): Promise<Keypair> {
    this.memory.payer ||= Keypair.random().secret();
    const old = Keypair.fromSecret(this.memory.payer);
    const has = await this.sender.money(old.publicKey());
    if (has >= needs) return old;
    // The faucet gives money only once to an account.
    const key = has === 0n ? old : Keypair.random();
    await fund(key.publicKey());
    this.memory.payer = key.secret();
    this.save();
    return key;
  }
}

/** The person wants to approve with another board, in the middle of the waiting. */
export class OtherBoard extends Error {
  constructor(readonly board: Promise<Board>) {
    super('Another board takes over.');
    board.catch(() => {});
  }
}

/** A board that is only drawn on the page. It signs when somebody clicks its button, and not before. */
export class DrawnBoard implements Board {
  readonly name = 'Practice board';
  /** Set while the board waits for its button. */
  waits: { press: () => void; leave: () => void; swap: (board: Promise<Board>) => void } | null = null;

  constructor(private readonly inside: SoftwareBoard, private readonly changed: () => void) {}

  publicKey(): Promise<Uint8Array> {
    return this.inside.publicKey();
  }

  async sign(digest: Uint8Array): Promise<Uint8Array> {
    try {
      await new Promise<void>((press, refuse) => {
        this.waits = { press, leave: () => refuse(new Error(NOT_PRESSED)), swap: (board) => refuse(new OtherBoard(board)) };
        this.changed();
      });
    } finally {
      this.waits = null;
    }
    return this.inside.sign(digest);
  }
}

function remember(): Memory {
  const empty: Memory = { payer: '', practice: '', books: {}, known: {}, locks: {} };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(SAVED) ?? '{}') };
  } catch {
    return empty;
  }
}
