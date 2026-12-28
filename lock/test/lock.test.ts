import { Account, Address, Keypair, Operation, rpc, SorobanDataBuilder, StrKey, xdr, type Transaction } from '@stellar/stellar-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashReport, MAINNET, TESTNET, type Report } from '@blast-radius/engine';
import { bytes, Gate, hex, proposalDigest, protocol, Refused, Sender, SoftwareBoard, type Proposal } from '../src/index.js';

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

it('signs what a person can read: the fingerprint is the one that the contract checks', () => {
  // This is what a real lock on testnet answered to digest(1) for this proposal.
  const digest = proposalDigest(TESTNET.passphrase, 'CCJJB7MKS5R2KLH7DWQBU7LZXNDLNQA35FICJE2P3BFN2DD7WGIYMGXK', {
    id: 1, target: 'CALBR4TRAYOMU4XXPYCFTKRO72DOS557JBEUJKHZI6RIMZSCJ6NRWXMS', testsHash: 'ab'.repeat(32), expires: 6488007,
    codeHash: 'b9cf4aa591dfcc0f10670c409538c3e1bbb042d134500c1c9b99c40c66e72933', reportA: null, reportB: null, boardApproved: false,
  });
  expect(hex(digest)).toBe('b2da472ca1722413dc0a4337a93fb572d937c4dcd2efdb1c5c5392274d5a4b75');
});

it('never sends anything on mainnet', () => expect(() => new Sender(MAINNET)).toThrow('testnet only'));

describe('a server of Stellar', () => {
  const hiccup = { code: -32603, message: 'internal error' };
  const sender = new Sender(TESTNET);
  const { api } = sender;
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('may have a bad moment', async () => {
    const ask = vi.spyOn(rpc.Server.prototype, 'getLatestLedger').mockRejectedValueOnce(hiccup).mockResolvedValue({ sequence: 7 } as never);
    expect((await api.getLatestLedger()).sequence).toBe(7);
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it('is asked only once when it says that something is not there', async () => {
    const ask = vi.spyOn(rpc.Server.prototype, 'getContractData').mockRejectedValue({ code: 404, message: 'Contract data not found' });
    await expect(api.getContractData('C', null as never)).rejects.toMatchObject({ code: 404 });
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('is not misunderstood: a missing account is no bad moment, and a bad moment is no missing account', async () => {
    const ask = vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockResolvedValue({ entries: [], latestLedger: 7 });
    expect(await sender.account(Keypair.random().publicKey())).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    ask.mockRejectedValue(hiccup);
    const answer = expect(sender.account(Keypair.random().publicKey())).rejects.toMatchObject({ code: 'NETWORK' });
    await vi.runAllTimersAsync();
    await answer;
  });
  it('gets the transactions of one account one after the other', async () => {
    const busy: string[] = [];
    const order: string[] = [];
    const quick = new Sender(TESTNET) as unknown as { send: Sender['send']; sendNow: (signer: Keypair, operations: unknown[]) => Promise<unknown> };
    quick.sendNow = async (signer, [name]) => {
      expect(busy).not.toContain(signer.publicKey());
      busy.push(signer.publicKey());
      await new Promise((resolve) => setTimeout(resolve, 5));
      busy.splice(busy.indexOf(signer.publicKey()), 1);
      order.push(name as string);
      if (name === 'second') throw new Error('no');
    };
    const [a, b] = [Keypair.random(), Keypair.random()];
    const all = [quick.send(a, 'first' as never), quick.send(a, 'second' as never), quick.send(b, 'other' as never), quick.send(a, 'third' as never)];
    expect((await Promise.allSettled(all)).map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
    expect(order).toEqual(['first', 'other', 'second', 'third']); // the other account did not have to wait
  });
  it('gets a call again when somebody else was faster', async () => {
    vi.useFakeTimers();
    const { SUCCESS, FAILED } = rpc.Api.GetTransactionStatus;
    const signer = Keypair.random();
    vi.spyOn(Sender.prototype, 'account').mockImplementation(async (address) => new Account(address, '1'));
    const sent = vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockImplementation(async () => ({ status: 'PENDING', hash: `${sent.mock.calls.length}` }) as never);
    const results = [FAILED, SUCCESS, FAILED, FAILED];
    vi.spyOn(rpc.Server.prototype, 'getTransaction').mockImplementation(async () => ({ status: results.shift() }) as never);
    const bump = Operation.bumpSequence({ bumpTo: '1' });
    const [good, bad] = [expect(sender.send(signer, bump)).resolves.toMatchObject({ hash: '2' }), expect(sender.send(signer, bump)).rejects.toThrow('4 failed on the network')];
    await vi.runAllTimersAsync();
    await Promise.all([good, bad]);
    expect(sent).toHaveBeenCalledTimes(4); // once more, and not for ever
  });
  describe('gets a call that fails', () => {
    const [payer, friend] = [Keypair.random(), Keypair.random()];
    const shop = StrKey.encodeContract(new Uint8Array(32).fill(1));
    const call = { contract: shop, fn: 'buy', args: [new Address(payer.publicKey()).toScVal()] };
    const agreement = (who: Keypair | null) => new xdr.SorobanAuthorizationEntry({
      credentials: who ? xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
        address: new Address(who.publicKey()).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
      })) : xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(shop).toScAddress(), functionName: 'buy', args: call.args })),
        subInvocations: [],
      }),
    });
    const invoked = (tx: Transaction) => {
      const { func, auth } = tx.operations[0] as unknown as { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] };
      if (func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a call');
      return { fn: func.invokeContract.functionName.toString(), auth: auth.map(({ credentials }) => credentials.type) };
    };

    /** A network where `buy` always fails, except inside of a runner that forgives it. */
    async function attempt(signers: [Keypair, ...Keypair[]], agreed: (Keypair | null)[] | null) {
      vi.useFakeTimers();
      vi.spyOn(Sender.prototype, 'account').mockImplementation(async (address) => new Account(address, '1'));
      vi.spyOn(rpc.Server.prototype, 'getLatestLedger').mockResolvedValue({ sequence: 7 } as never);
      vi.spyOn(rpc.Server.prototype, 'simulateTransaction').mockImplementation(async (tx) => (invoked(tx as Transaction).fn === 'buy'
        ? { error: 'HostError: Error(Contract, #1)', events: [], id: '1', latestLedger: 7, _parsed: true }
        : { transactionData: new SorobanDataBuilder(), minResourceFee: '5', result: { auth: [], retval: xdr.ScVal.scvVoid() }, events: [], id: '1', latestLedger: 7, _parsed: true }) as never);
      const sent = vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockResolvedValue({ status: 'PENDING', hash: 'abc' } as never);
      vi.spyOn(rpc.Server.prototype, 'getTransaction').mockResolvedValue({ status: 'FAILED' } as never);
      const landed = sender.attempt(signers, call, agreed ? { like: agreed.map(agreement) } : {});
      await vi.runAllTimersAsync();
      expect(await landed).toMatchObject({ status: 'FAILED', txHash: 'abc' });
      expect(sent).toHaveBeenCalledTimes(1);
      return { ...invoked(sent.mock.calls[0]![0] as Transaction), runner: (await landed).runner };
    }
    it('and sends it anyway, so that the failure is on the ledger', async () => {
      expect(await attempt([payer], [null])).toEqual({ fn: 'buy', auth: ['sorobanCredentialsSourceAccount'] });
    });
    it('and lets everybody sign it, so that it fails for its own reason', async () => {
      expect(await attempt([payer, friend], [null, friend])).toEqual({ fn: 'buy', auth: ['sorobanCredentialsSourceAccount', 'sorobanCredentialsAddress'] });
      const asked = vi.mocked(rpc.Server.prototype.simulateTransaction).mock.calls.map(([tx]) => invoked(tx as Transaction));
      expect(asked).toEqual([{ fn: 'buy', auth: [] }, { fn: 'exec', auth: ['sorobanCredentialsSourceAccount', 'sorobanCredentialsAddress'] }]);
    });
    it('and says so when the failure has to stay inside of a runner', async () => {
      expect(await attempt([payer], null)).toMatchObject({ fn: 'exec', runner: TESTNET.runners[0]!.id });
    });
  });
  it('gets plain words when it stays silent', async () => {
    vi.useFakeTimers();
    vi.spyOn(rpc.Server.prototype, 'getLatestLedger').mockRejectedValue(hiccup);
    const answer = expect(api.getLatestLedger()).rejects.toMatchObject({ code: 'NETWORK', message: expect.stringContaining('internal error') });
    await vi.runAllTimersAsync();
    await answer;
  });
});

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
