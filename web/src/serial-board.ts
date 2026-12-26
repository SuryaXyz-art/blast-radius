import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { bytes, hex, protocol, type Board } from '@blast-radius/lock';

/** The parts of Web Serial that we use. TypeScript does not ship them. */
interface Port {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}
interface Serial {
  requestPort(): Promise<Port>;
  getPorts(): Promise<Port[]>;
}
const serial = (navigator as { serial?: Serial }).serial;
export const canUseBoard = serial !== undefined;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** What the person should know while the board is busy. */
export type Moment = 'press' | 'reconnect';
type Answer = NonNullable<ReturnType<typeof protocol.read>>;

/** Sends one command and hands over each answer until `accept` returns true. */
async function talk(port: Port, command: string, accept: (answer: Answer) => boolean, limitMs: number): Promise<Answer> {
  await port.open({ baudRate: 115_200 });
  const reader = port.readable!.getReader();
  const timer = setTimeout(() => void reader.cancel().catch(() => {}), limitMs);
  try {
    const writer = port.writable!.getWriter();
    // The first return clears whatever was half typed.
    await writer.write(new TextEncoder().encode(`\r${command}\r`));
    writer.releaseLock();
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
    clearTimeout(timer);
    reader.releaseLock();
    // A port that has just been unplugged may never finish closing.
    await Promise.race([port.close().catch(() => {}), wait(2000)]);
  }
}

/** A Baochip Dabao with the firmware from /firmware, on a USB cable. */
export class DabaoBoard implements Board {
  readonly name = 'Dabao board';

  private constructor(private port: Port, private readonly key: Uint8Array, private readonly tell: (moment: Moment) => void) {}

  /** Must be called from a click: the browser then asks which device to use. */
  static async connect(tell: (moment: Moment) => void): Promise<DabaoBoard> {
    if (!serial) throw new Error('This browser can not talk to USB boards. Use Chrome or Edge on a computer.');
    const port = await serial.requestPort();
    const answer = await talk(port, protocol.askKey, (a) => a.kind === 'key' || a.kind === 'error', 6000)
      .catch((error: Error) => { throw new Error(`No answer from the board. Does it run our firmware? (${error.message})`); });
    if (answer.kind !== 'key') throw new Error(`The board refused: ${answer.kind === 'error' ? answer.reason : 'no key'}.`);
    return new DabaoBoard(port, bytes(answer.value), tell);
  }

  publicKey(): Promise<Uint8Array> {
    return Promise.resolve(this.key);
  }

  async sign(digest: Uint8Array): Promise<Uint8Array> {
    const message = hex(digest);
    let answer: Answer;
    try {
      answer = await talk(this.port, protocol.askApproval(message), (a) => {
        if (a.kind === 'touch') this.tell('press');
        return a.kind === 'signature' || a.kind === 'error';
      }, 75_000); // the board itself gives up after 60 seconds
    } catch {
      // The button also resets the USB port. The board keeps the signature, so we find it again and ask.
      this.tell('reconnect');
      answer = await this.fetchAgain(message);
    }
    if (answer.kind !== 'signature') throw new Error(`The board did not sign: ${answer.kind === 'error' ? answer.reason : 'no answer'}.`);
    const signature = bytes(answer.value);
    const fits = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(this.key as never)).verify(digest as never, signature as never);
    if (!fits) throw new Error('The signature of the board does not fit its key.');
    return signature;
  }

  private async fetchAgain(message: string): Promise<Answer> {
    for (let i = 0; i < 20; i++) {
      await wait(1000);
      for (const port of await serial!.getPorts()) {
        try {
          const answer = await talk(port, protocol.askAgain(message), (a) => a.kind === 'signature' || a.kind === 'error', 2500);
          this.port = port;
          return answer;
        } catch {
          // Not back yet, or another device.
        }
      }
    }
    throw new Error('The connection to the board was lost, and no signature came back. Unplug the board, plug it in again, and ask for a new press.');
  }
}
