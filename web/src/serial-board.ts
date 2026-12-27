import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { bytes, hex, protocol, type Board } from '@blast-radius/lock';

/** The parts of Web Serial that we use. TypeScript does not ship them. */
interface Port {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}
interface Serial extends EventTarget {
  requestPort(options: { filters: object[] }): Promise<Port>;
  getPorts(): Promise<Port[]>;
}
const serial = (globalThis.navigator as { serial?: Serial } | undefined)?.serial;
export const canUseBoard = serial !== undefined;

/** How a Dabao with our program introduces itself on USB. */
const DABAO = { usbVendorId: 0x1209, usbProductId: 0x3613 };
const isDabao = (port: Port) => port.getInfo().usbVendorId === DABAO.usbVendorId && port.getInfo().usbProductId === DABAO.usbProductId;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** What the person should know while the board is busy. */
export type Moment = 'press' | 'reconnect';
export const PRESS: Record<Moment, string> = {
  press: 'Press the PROG button on the Dabao now, for about half a second. You have one minute.',
  reconnect: 'The button cut the USB link for a moment, which is normal. Finding the board again… If this takes longer than ten seconds, press PROG once more.',
};
const SILENT = 'Your Dabao is plugged in, but it does not answer. Unplug it and plug it in again, without holding PROG.';
const TAKEN = 'Another tab or program is using your Dabao. Close it, then load this page again.';
export const NOT_PRESSED = 'You did not press, so nothing was signed.';
type Answer = NonNullable<ReturnType<typeof protocol.read>>;

/** A port can be open only once, so every talk waits for the one before. */
let before: Promise<unknown> = Promise.resolve();
function talk(...what: Parameters<typeof talkNow>): Promise<Answer> {
  const turn = before.then(() => talkNow(...what));
  before = turn.catch(() => {});
  return turn;
}

/** Sends one command and hands over each answer until `accept` returns true. */
async function talkNow(port: Port, command: string, accept: (answer: Answer) => boolean, limitMs: number, stop?: AbortSignal): Promise<Answer> {
  await port.open({ baudRate: 115_200 }).catch(() => { throw new Error(TAKEN); });
  const reader = port.readable!.getReader();
  const giveUp = (ms: number) => setTimeout(() => void reader.cancel().catch(() => {}), ms);
  const timers = [giveUp(limitMs)];
  const send = async (text: string) => {
    const writer = port.writable!.getWriter();
    try {
      await writer.write(new TextEncoder().encode(text));
    } finally {
      writer.releaseLock();
    }
  };
  // A new line ends the waiting for the button.
  const leave = () => {
    timers.push(giveUp(2000));
    void send('\r').catch(() => {});
  };
  stop?.addEventListener('abort', leave);
  try {
    // The first return clears whatever was half typed.
    await send(`\r${command}\r`);
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('The board did not answer in time.');
      text += decoder.decode(value, { stream: true });
      const lines = text.split(/[\r\n]+/);
      text = lines.pop() ?? '';
      for (const line of lines) {
        const answer = protocol.read(line);
        if (answer && accept(answer)) return answer;
      }
    }
  } finally {
    timers.forEach(clearTimeout);
    stop?.removeEventListener('abort', leave);
    reader.releaseLock();
    // A port that has just been unplugged may never finish closing.
    await Promise.race([port.close().catch(() => {}), wait(2000)]);
  }
}

/** Says when a Dabao that this browser may use comes or goes. PROG cuts the link too, so a press looks like a very short visit. */
export function onPlug(job: (here: boolean) => void): void {
  serial?.addEventListener('connect', ({ target }) => { if (isDabao(target as unknown as Port)) job(true); });
  serial?.addEventListener('disconnect', ({ target }) => { if (isDabao(target as unknown as Port)) job(false); });
}

/** A Baochip Dabao with the firmware from /firmware, on a USB cable. */
export class DabaoBoard implements Board {
  readonly name = 'Dabao board';
  /** Hears what the person should do. */
  tell: (moment: Moment) => void = () => {};
  /** Set from the question until the answer. */
  busy = false;
  /** Set while the board waits for its button. */
  waits: { leave: () => void } | null = null;

  private constructor(private port: Port, private readonly key: Uint8Array) {}

  /** Shows the device list of the browser. Must be called right after a click. */
  static async choose(): Promise<DabaoBoard> {
    if (!serial) throw new Error('This browser can not talk to USB boards. Use Chrome or Edge on a computer.');
    const port = await serial.requestPort({ filters: [DABAO] })
      .catch(() => { throw new Error('You did not choose a board. If it is not in the list, unplug it and try another USB cable.'); });
    return DabaoBoard.meet(port);
  }

  /** The Dabao that this browser may use already. Needs no click. Null when none is plugged in. */
  static async known(): Promise<DabaoBoard | null> {
    const port = (await serial?.getPorts() ?? []).find(isDabao);
    return port ? DabaoBoard.meet(port) : null;
  }

  private static async meet(port: Port): Promise<DabaoBoard> {
    // Right after it was plugged in, the computer may not be ready yet.
    for (let attempt = 1; ; attempt++) {
      try {
        const answer = await talk(port, protocol.askKey, (a) => a.kind === 'key', 800);
        return new DabaoBoard(port, bytes((answer as { value: string }).value));
      } catch (error) {
        if (attempt === 4) throw (error as Error).message === TAKEN ? error : new Error(SILENT);
        await wait(400);
      }
    }
  }

  publicKey(): Promise<Uint8Array> {
    return Promise.resolve(this.key);
  }

  /** After a new link, the browser may have a new port for the same board. */
  moveTo(same: DabaoBoard): void {
    this.port = same.port;
  }

  async sign(digest: Uint8Array): Promise<Uint8Array> {
    this.busy = true;
    try {
      return await this.askForPress(digest);
    } finally {
      this.busy = false;
      this.waits = null;
    }
  }

  private async askForPress(digest: Uint8Array): Promise<Uint8Array> {
    const message = hex(digest);
    const stop = new AbortController();
    let asked = false;
    const ask = () => talk(this.port, protocol.askApproval(message), (a) => {
      if (a.kind === 'touch') {
        asked = true;
        this.waits = { leave: () => stop.abort() };
        this.tell('press');
      }
      return a.kind === 'signature' || a.kind === 'error' || a.kind === 'stopped';
    }, 75_000, stop.signal); // the board itself gives up after 60 seconds
    let answer: Answer;
    try {
      answer = await ask().catch(async (error: Error) => {
        if (asked) throw error;
        // An earlier press may have given the board a new port.
        await this.search(protocol.askKey, (a) => a.kind === 'key' && a.value === hex(this.key));
        return ask();
      });
    } catch (error) {
      if (stop.signal.aborted) throw new Error(NOT_PRESSED);
      if (!asked) throw error;
      // The button also resets the USB port. The board keeps the signature, so we find it again and ask.
      this.waits = null;
      this.tell('reconnect');
      answer = await this.search(protocol.askAgain(message), (a) => a.kind === 'signature' || a.kind === 'error');
    }
    if (answer.kind === 'stopped' || stop.signal.aborted) throw new Error(NOT_PRESSED);
    if (answer.kind !== 'signature') throw new Error(`The board did not sign: ${answer.kind === 'error' ? answer.reason : 'no answer'}.`);
    const signature = bytes(answer.value);
    const fits = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(this.key as never)).verify(digest as never, signature as never);
    if (!fits) throw new Error('The signature of the board does not fit its key.');
    return signature;
  }

  /** Goes through all boards until this one is back and answers. */
  private async search(command: string, accept: (answer: Answer) => boolean): Promise<Answer> {
    for (let i = 0; i < 20; i++) {
      await wait(1000);
      for (const port of (await serial!.getPorts()).filter(isDabao)) {
        try {
          const answer = await talk(port, command, accept, 2500);
          this.port = port;
          return answer;
        } catch {
          // Not back yet, or another board.
        }
      }
    }
    throw new Error('The connection to the board was lost, and no signature came back. Unplug the board, plug it in again, and ask for a new press.');
  }
}
