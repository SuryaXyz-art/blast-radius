import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { hashReport, MAINNET, TESTNET, type Report } from '@blast-radius/engine';
import { bytes, Gate, hex, protocol, Refused, Sender, SoftwareBoard, type Proposal } from '../src/index.js';

const proposal: Proposal = {
  id: 1, target: 'CTARGET', codeHash: 'aa', testsHash: 'bb', expires: 9, reportA: null, reportB: null, boardApproved: false,
};
const report = (more: Partial<Report>) => ({ contract: 'CTARGET', newCode: 'aa', testsHash: 'bb', outcome: 'holds', summary: 'x', ...more }) as Report;
const gate = new Gate(new Sender(TESTNET), 'CGATE');
const pass = (more: Partial<Report>) => gate.witness(Keypair.random(), proposal, report(more));

describe('a witness', () => {
  it.each([
    ['breaks'], ['review'], ['no-verdict'],
  ] as const)('refuses when the result is "%s"', async (outcome) => {
    await expect(pass({ outcome })).rejects.toBeInstanceOf(Refused);
  });
  it.each([
    [{ contract: 'COTHER' }], [{ newCode: 'cc' }], [{ testsHash: 'cc' }],
  ])('refuses a report about something else: %j', async (more) => {
    await expect(pass(more)).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });
});

it('never sends anything on mainnet', () => expect(() => new Sender(MAINNET)).toThrow('testnet only'));

it('gives a changed report another fingerprint', () => {
  expect(hashReport(report({}))).not.toBe(hashReport(report({ outcome: 'breaks' })));
});

it('signs with the practice board', async () => {
  const board = new SoftwareBoard();
  const digest = crypto.getRandomValues(new Uint8Array(32));
  const key = Keypair.fromPublicKey(Keypair.fromSecret(board.secret()).publicKey());
  expect(key.verify(Buffer.from(digest), Buffer.from(await board.sign(digest)))).toBe(true);
});

describe('the language of the board', () => {
  it('reads answers and skips everything else', () => {
    expect(protocol.read(`BR|KEY|${'ab'.repeat(32)}\r`)).toEqual({ kind: 'key', value: 'ab'.repeat(32) });
    expect(protocol.read('BR|TOUCH|')).toEqual({ kind: 'touch' });
    expect(protocol.read('BR|ERR|nobody pressed the button')).toEqual({ kind: 'error', reason: 'nobody pressed the button' });
    for (const noise of ['~~Baremetal up!~~', 'br-key', 'BR|KEY|abc', 'BR|SIG|', '']) expect(protocol.read(noise)).toBeNull();
  });
  it('turns bytes into text and back', () => {
    expect(hex(bytes('00ff10'))).toBe('00ff10');
    expect(() => bytes('xyz')).toThrow();
  });
});
