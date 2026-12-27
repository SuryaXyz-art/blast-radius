import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDabao, usb } from './fake-dabao.js';

const { DabaoBoard } = await import('../src/serial-board.js');
const digest = Uint8Array.from({ length: 32 }, (_, i) => i);
let real: FakeDabao;
const fits = (signature: Uint8Array, signed = digest) => real.key.verify(Buffer.from(signed), Buffer.from(signature));

describe('DabaoBoard', () => {
  beforeEach(() => {
    real = usb.plugged = new FakeDabao();
    usb.allowed = false;
  });

  it('asks for a press and returns a signature that fits', async () => {
    const dabao = await DabaoBoard.choose();
    const tell = dabao.tell = vi.fn();
    expect(fits(await dabao.sign(digest))).toBe(true);
    expect(tell.mock.calls).toEqual([['press']]);
  });

  it('finds the board again when the button cuts the USB connection', async () => {
    real.losesPortOnPress = true;
    const dabao = await DabaoBoard.choose();
    const tell = dabao.tell = vi.fn();
    expect(fits(await dabao.sign(digest))).toBe(true);
    expect(real.opens).toBe(3);
    expect(tell.mock.calls).toEqual([['press'], ['reconnect']]);
  });

  it('signs a second change after the first press has replaced the port', async () => {
    const dabao = await DabaoBoard.choose();
    await dabao.sign(digest);
    usb.plugged = new FakeDabao(real.key);
    real.open = async () => { throw new Error('Failed to open serial port.'); };
    const second = digest.map((byte) => byte ^ 1);
    expect(fits(await dabao.sign(second), second)).toBe(true);
  });

  it('says so when nobody presses', async () => {
    real.person = 'sleeps';
    const dabao = await DabaoBoard.choose();
    await expect(dabao.sign(digest)).rejects.toThrow('nobody pressed the button');
  });

  it('stops the waiting when the person changes their mind, and works again at once', async () => {
    real.person = 'is still thinking';
    const dabao = await DabaoBoard.choose();
    dabao.tell = () => dabao.waits!.leave();
    await expect(dabao.sign(digest)).rejects.toThrow('You did not press, so nothing was signed.');
    expect(dabao).toMatchObject({ busy: false, waits: null });
    real.person = 'presses';
    dabao.tell = () => {};
    expect(fits(await dabao.sign(digest))).toBe(true);
  });

  it('refuses a signature from another key', async () => {
    real.wrongKey = true;
    const dabao = await DabaoBoard.choose();
    await expect(dabao.sign(digest)).rejects.toThrow('does not fit');
  });

  it('finds a board that the browser knows, without the device list', async () => {
    expect(await DabaoBoard.known()).toBeNull();
    usb.allowed = true;
    const lists = usb.lists;
    expect(await (await DabaoBoard.known())!.publicKey()).toEqual(Uint8Array.from(real.key.rawPublicKey()));
    expect(usb.lists).toBe(lists);
  });

  it('uses plain words when nobody chooses a board', async () => {
    usb.plugged = null;
    await expect(DabaoBoard.choose()).rejects.toThrow('You did not choose a board.');
  });
});
