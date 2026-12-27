import { Keypair } from '@stellar/stellar-sdk';
import { bytes, hex } from '@blast-radius/lock';
import { vi } from 'vitest';

/** Acts like the firmware in /firmware/approver.rs, including a USB port that dies when the button is pressed. */
export class FakeDabao {
  constructor(readonly key = Keypair.random()) {}
  losesPortOnPress = false;
  /** What the person at the button does. */
  person: 'presses' | 'sleeps' | 'is still thinking' = 'presses';
  /** Plugged in, but its program is stuck. */
  deaf = false;
  wrongKey = false;
  opens = 0;
  private last: string | null = null;
  private waiting = false;
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;

  getInfo() {
    return { usbVendorId: 0x1209, usbProductId: 0x3613 };
  }

  async open() {
    this.opens++;
    let out!: ReadableStreamDefaultController<Uint8Array>;
    this.readable = new ReadableStream({ start: (c) => { out = c; } });
    const say = (text: string) => out.enqueue(new TextEncoder().encode(text));
    this.writable = new WritableStream({
      write: (chunk) => {
        if (this.deaf) return;
        if (this.waiting) {
          this.waiting = false;
          say('BR|STOPPED|\r\n');
        }
        for (const line of new TextDecoder().decode(chunk).split('\r').filter(Boolean)) {
          say(`${line}\r\n`); // the board repeats what it hears
          const [command, value = ''] = line.split(' ');
          if (command === 'br-key') say(`BR|KEY|${hex(this.key.rawPublicKey())}\r\n`);
          if (command === 'br-result') say(this.last ? `BR|SIG|${this.last}\r\n` : 'BR|ERR|nothing signed\r\n');
          if (command === 'br-approve') {
            say('BR|TOU');
            say('CH|\r\n');
            if (this.person === 'sleeps') return say('BR|ERR|nobody pressed the button\r\n');
            if (this.person === 'is still thinking') return void (this.waiting = true);
            this.last = hex((this.wrongKey ? Keypair.random() : this.key).sign(bytes(value)));
            if (this.losesPortOnPress) return void setTimeout(() => out.error(new Error('The device has been lost.')), 5);
            say(`BR|SIG|${this.last}\r\n`);
          }
        }
      },
    });
  }
  async close() {}
}

/** The USB side of a browser. Whoever closes the device list chooses nothing. */
export class FakeUsb extends EventTarget {
  plugged: FakeDabao | null = null;
  /** The browser may use the board without asking. */
  allowed = false;
  lists = 0;
  private page = new AbortController();

  async requestPort() {
    this.lists++;
    if (!this.plugged) throw new DOMException("Failed to execute 'requestPort' on 'Serial': No port selected by the user.", 'NotFoundError');
    this.allowed = true;
    return this.plugged;
  }

  async getPorts() {
    return this.plugged && this.allowed ? [this.plugged] : [];
  }

  plug(board: FakeDabao): void {
    this.plugged = board;
    this.tell('connect', board);
  }

  unplug(): void {
    const board = this.plugged!;
    this.plugged = null;
    this.tell('disconnect', board);
  }

  /** Every test has its own page. The pages of earlier tests hear nothing any more. */
  newPage(): void {
    this.page.abort();
    this.page = new AbortController();
  }

  override addEventListener(name: string, job: EventListener): void {
    super.addEventListener(name, job, { signal: this.page.signal });
  }

  private tell(name: string, board: FakeDabao): void {
    if (this.allowed) this.dispatchEvent(Object.defineProperty(new Event(name), 'target', { value: board }));
  }
}

export const usb = new FakeUsb();
vi.stubGlobal('navigator', { serial: usb });
vi.stubGlobal('document', { hidden: false });
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
