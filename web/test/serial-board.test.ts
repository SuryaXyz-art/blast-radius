import { Keypair } from '@stellar/stellar-sdk';
import { bytes, hex } from '@blast-radius/lock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Acts like the firmware in /firmware/approver.rs, including a USB port that dies when the button is pressed. */
class FakeDabao {
  constructor(readonly key = Keypair.random()) {}
  losesPortOnPress = false;
  pressed = true;
  wrongKey = false;
  opens = 0;
  private last: string | null = null;
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;

  async open() {
    this.opens++;
    let out!: ReadableStreamDefaultController<Uint8Array>;
    this.readable = new ReadableStream({ start: (c) => { out = c; } });
    const say = (text: string) => out.enqueue(new TextEncoder().encode(text));
    this.writable = new WritableStream({
      write: (chunk) => {
        for (const line of new TextDecoder().decode(chunk).split('\r').filter(Boolean)) {
          say(`${line}\r\n`); // the board repeats what it hears
          const [command, value = ''] = line.split(' ');
          if (command === 'br-key') say(`BR|KEY|${hex(this.key.rawPublicKey())}\r\n`);
          if (command === 'br-result') say(this.last ? `BR|SIG|${this.last}\r\n` : 'BR|ERR|nothing signed\r\n');
          if (command === 'br-approve') {
            say('BR|TOU');
            say('CH|\r\n');
            if (!this.pressed) return say('BR|ERR|nobody pressed the button\r\n');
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

const board = { current: new FakeDabao() };
vi.stubGlobal('navigator', { serial: { requestPort: async () => board.current, getPorts: async () => [board.current] } });
const { DabaoBoard } = await import('../src/serial-board.js');
const digest = Uint8Array.from({ length: 32 }, (_, i) => i);

describe('DabaoBoard', () => {
  beforeEach(() => { board.current = new FakeDabao(); });

  it('asks for a press and returns a signature that fits', async () => {
    const tell = vi.fn();
    const dabao = await DabaoBoard.connect(tell);
    const signature = await dabao.sign(digest);
    expect(tell.mock.calls).toEqual([['press']]);
    expect(board.current.key.verify(Buffer.from(digest), Buffer.from(signature))).toBe(true);
  });

  it('finds the board again when the button cuts the USB connection', async () => {
    board.current.losesPortOnPress = true;
    const tell = vi.fn();
    const dabao = await DabaoBoard.connect(tell);
    const signature = await dabao.sign(digest);
    expect(board.current.key.verify(Buffer.from(digest), Buffer.from(signature))).toBe(true);
    expect(board.current.opens).toBe(3);
    expect(tell.mock.calls).toEqual([['press'], ['reconnect']]);
  });

  it('signs a second change after the first press has replaced the port', async () => {
    const dabao = await DabaoBoard.connect(() => {});
    await dabao.sign(digest);
    const old = board.current;
    board.current = new FakeDabao(old.key);
    old.open = async () => { throw new Error('Failed to open serial port.'); };
    const second = digest.map((byte) => byte ^ 1);
    const signature = await dabao.sign(second);
    expect(old.key.verify(Buffer.from(second), Buffer.from(signature))).toBe(true);
  });

  it('says so when nobody presses', async () => {
    board.current.pressed = false;
    const dabao = await DabaoBoard.connect(() => {});
    await expect(dabao.sign(digest)).rejects.toThrow('nobody pressed the button');
  });

  it('refuses a signature from another key', async () => {
    board.current.wrongKey = true;
    const dabao = await DabaoBoard.connect(() => {});
    await expect(dabao.sign(digest)).rejects.toThrow('does not fit');
  });
});
