import { Keypair } from '@stellar/stellar-sdk';
import { BlastError, TESTNET } from '@blast-radius/engine';
import { Book, type Approval, type Step } from '@blast-radius/guard';
import { fund, hex, Refused, Sender, SoftwareBoard, type Board } from '@blast-radius/lock';
import { DabaoBoard, PRESS } from './serial-board.js';

const SAVED = 'blast-radius-guard';

/** What this browser remembers. The keys are for testnet only: one pays the fees, one is the practice board. */
interface Memory {
  payer: string;
  practice: string;
  /** Approval book of each board that was used here. */
  books: Record<string, string>;
  /** The book that each project had when it was seen first, and whether anybody ever pressed for it. */
  known: Record<string, { book: string; pressed: boolean }>;
}

export interface Press extends Approval { tx: string }

/** What the owner has on the desk: the boards, the approval book of each board, and an account with play money for the fees. */
export class Desk {
  readonly sender = new Sender(TESTNET);
  readonly memory: Memory = remember();
  private dabao: DabaoBoard | null = null;
  private paid: Promise<Keypair> | null = null;
  private say: (text: string) => void = () => {};

  get connected(): boolean {
    return this.dabao !== null;
  }

  /** Call this first after a click, because the browser shows its device list only then. */
  async connect(): Promise<DabaoBoard> {
    return this.dabao ??= await DabaoBoard.connect((moment) => this.say(PRESS[moment]));
  }

  practiceBoard(): SoftwareBoard {
    this.memory.practice ||= Keypair.random().secret();
    return new SoftwareBoard(Keypair.fromSecret(this.memory.practice));
  }

  /** The approval book of a board. One board needs only one, for all projects of its owner. */
  async openBook(board: Board): Promise<Book> {
    const key = await board.publicKey();
    const known = this.memory.books[hex(key)];
    const old = known ? new Book(this.sender, known) : null;
    const usable = old !== null && await old.board().then(() => true, (error) => {
      if (error instanceof BlastError && error.code === 'NOT_FOUND') return false;
      throw error;
    });
    const book = usable ? old : (await Book.create(this.sender, await this.payer(), key)).book;
    this.memory.books[hex(key)] = book.id;
    return book;
  }

  /** Asks the board to approve one step, and writes its approval into the book. */
  async press(book: Book, board: Board, step: Step, say: (text: string) => void): Promise<Press> {
    this.say = say;
    say('Asking the board…');
    // Stellar would refuse this too. Asking first saves a person a useless press on the button.
    if (board === this.dabao && hex(await board.publicKey()) !== hex(await book.board())) {
      this.dabao = null; // the next click shows the device list again
      throw new Refused(null, 'This Dabao is not the board of this project. A press on it would not count.');
    }
    const payer = this.payer();
    payer.catch(() => {});
    const signature = await board.sign(book.digest(step)).catch((error) => {
      if (board === this.dabao) this.dabao = null; // here too
      throw error;
    });
    say('Writing the approval on Stellar…');
    const { hash: tx } = await book.approve(await payer, step, signature);
    return { at: new Date(), signature, tx };
  }

  save(): void {
    localStorage.setItem(SAVED, JSON.stringify(this.memory));
  }

  /** An account with play money for the fees. It has no other power, because only the board can approve. */
  private payer(): Promise<Keypair> {
    this.memory.payer ||= Keypair.random().secret();
    const key = Keypair.fromSecret(this.memory.payer);
    this.paid ??= this.sender.api.getAccount(key.publicKey()).catch(() => fund(key.publicKey())).then(() => key);
    this.paid.catch(() => { this.paid = null; });
    return this.paid;
  }
}

/** A board that is only drawn on the page. It signs when somebody clicks its button, and not before. */
export class DrawnBoard implements Board {
  readonly name = 'Practice board';
  /** Set while the board waits for its button. */
  waits: { press: () => void; leave: () => void } | null = null;

  constructor(private readonly inside: SoftwareBoard, private readonly changed: () => void) {}

  publicKey(): Promise<Uint8Array> {
    return this.inside.publicKey();
  }

  async sign(digest: Uint8Array): Promise<Uint8Array> {
    try {
      await new Promise<void>((press, refuse) => {
        this.waits = { press, leave: () => refuse(new Error('You did not press, so nothing was signed.')) };
        this.changed();
      });
    } finally {
      this.waits = null;
    }
    return this.inside.sign(digest);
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
