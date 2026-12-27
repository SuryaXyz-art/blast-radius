import { hex } from '@blast-radius/lock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDabao, usb } from './fake-dabao.js';

const { Desk } = await import('../src/desk.js');
const digest = new Uint8Array(32).fill(7);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('the real board on the desk', () => {
  let real: FakeDabao;
  beforeEach(() => {
    vi.useFakeTimers();
    usb.newPage();
    real = usb.plugged = new FakeDabao();
    usb.allowed = true;
  });
  afterEach(() => vi.useRealTimers());

  /** A desk with a room that writes down what it hears. */
  async function open(useful = true) {
    const desk = new Desk();
    const heard: string[] = [];
    desk.join({ boardChanged: () => { heard.push(desk.link); }, boardPressed: () => { heard.push('pressed'); return useful; } });
    await pass(100);
    return { desk, heard };
  }
  /** PROG cuts the USB link while it is held down. The browser then has a new port for the same board. */
  async function press(ms = 700) {
    usb.unplug();
    await pass(ms);
    usb.plug(real = Object.assign(new FakeDabao(real.key), { deaf: real.deaf }));
    await pass(100);
  }

  it('is found by itself, so that nobody has to click', async () => {
    const lists = usb.lists;
    const { desk, heard } = await open();
    expect(heard).toEqual(['ready']);
    expect(await desk.connect()).toBe(desk.dabao);
    expect(usb.lists).toBe(lists);
  });

  it('is not used before the person has allowed it once', async () => {
    usb.allowed = false;
    const { desk, heard } = await open();
    expect([desk.link, heard]).toEqual(['none', []]);
    await desk.connect();
    expect(heard).toEqual(['ready']);
  });

  it('feels a press that nobody asked for, and still works after it', async () => {
    const { desk, heard } = await open();
    const board = desk.dabao!;
    await press();
    expect(heard).toEqual(['ready', 'ready', 'pressed']); // it never says that the board is gone
    expect(desk.dabao).toBe(board); // rooms may keep it
    expect(real.key.verify(digest as never, await desk.sign(board, digest, '#1', () => {}) as never)).toBe(true);
  });

  it('gives a press to the first room that can use it', async () => {
    const { desk, heard } = await open(false);
    const [second, third] = [vi.fn(() => true), vi.fn(() => true)];
    for (const boardPressed of [second, third]) desk.join({ boardChanged: () => {}, boardPressed });
    await press();
    expect(heard.at(-1)).toBe('pressed');
    expect([second.mock.calls.length, third.mock.calls.length]).toEqual([1, 0]);
  });

  it('does not take a press that was asked for as a second one', async () => {
    const { desk, heard } = await open();
    real.losesPortOnPress = true;
    const answer = desk.sign(desk.dabao!, digest, '#1', () => {});
    await pass(20);
    await press();
    Object.assign(real, { last: hex(real.key.sign(digest as never)) }); // the board remembers what it signed
    await pass(3000);
    expect(real.key.verify(digest as never, await answer as never)).toBe(true);
    expect(heard).not.toContain('pressed');
    expect(heard).not.toContain('away');
  });

  it('says so when the board is plugged in but deaf, and when it is well again', async () => {
    const { heard } = await open();
    real.deaf = true;
    await press();
    await pass(5000);
    expect(heard).toEqual(['ready', 'silent']);
    real.deaf = false;
    await press();
    expect(heard.slice(2)).toEqual(['ready', 'pressed']);
  });

  it('notices an unplugged cable, and the board when it is back', async () => {
    const { heard } = await open();
    usb.unplug();
    await pass(2000);
    expect(heard).toEqual(['ready']); // could still be a press
    await pass(1500);
    expect(heard).toEqual(['ready', 'away']);
    usb.plug(real);
    await pass(100);
    expect(heard).toEqual(['ready', 'away', 'ready']); // that was a cable, not a press
  });

  it('asks for one press at a time, and can be stopped', async () => {
    const { desk } = await open();
    real.person = 'is still thinking';
    const said: string[] = [];
    const first = desk.sign(desk.dabao!, digest, '#1', (text) => { said.push(text); });
    await pass(20);
    expect(said).toEqual([expect.stringContaining('Press the PROG button')]);
    expect(desk.question).toBe('#1');
    await expect(desk.sign(desk.dabao!, digest, '#1', () => {})).rejects.toThrow('still waits for another press');
    desk.dabao!.waits!.leave();
    await expect(first).rejects.toThrow('nothing was signed');
    expect(desk.question).toBeNull();
  });

  it('keeps a press to itself while nobody sees the page', async () => {
    const { heard } = await open();
    vi.stubGlobal('document', { hidden: true });
    await press();
    vi.stubGlobal('document', { hidden: false });
    expect(heard).toEqual(['ready', 'ready']);
  });

  it('says when another program has the board', async () => {
    real.open = async () => { throw new Error('Failed to open serial port.'); };
    const { desk } = await open();
    await pass(3000);
    expect([desk.link, desk.trouble]).toEqual(['silent', expect.stringContaining('Another tab or program')]);
  });

  it('notices a board that went away in the middle of the waiting', async () => {
    const { desk, heard } = await open();
    real.losesPortOnPress = true;
    const answer = desk.sign(desk.dabao!, digest, '#1', () => {}).catch((error: Error) => error.message);
    await pass(20);
    usb.unplug();
    await pass(30_000);
    expect(await answer).toContain('no signature came back');
    expect([desk.link, heard.at(-1)]).toEqual(['away', 'away']);
  });
});
