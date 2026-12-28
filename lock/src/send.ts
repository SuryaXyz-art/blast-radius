import { Account, authorizeEntry, BASE_FEE, Keypair, Operation, rpc, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import { BlastError, runnerArgs, signerOf, type Call, type NetworkConfig } from '@blast-radius/engine';

/** A contract said no. `code` is its own error number. */
export class Refused extends Error {
  constructor(readonly code: number | null, message: string) {
    super(message);
    this.name = 'Refused';
  }
}

/** It passed the dry run and still failed: somebody else changed the same thing in between. */
class Overtaken extends Refused {}

export interface Receipt {
  hash: string;
  value: xdr.ScVal | null;
}

/** A transaction that is on the ledger, whatever came out. */
export type Landed = rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse;

const TRIES = 5;

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function refusal(text: string): Refused {
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const first = /HostError: (Error\([^)]*\))/.exec(text)?.[1] ?? text.split('\n')[0]!.slice(0, 160);
  return new Refused(code ? Number(code) : null, first);
}

/** Public servers have bad moments. Asking again is safe for every question, because even the same transaction counts only once. */
function patient(server: rpc.Server): rpc.Server {
  return new Proxy(server, {
    get(target, name) {
      const method: unknown = Reflect.get(target, name);
      if (typeof method !== 'function') return method;
      return async (...args: unknown[]) => {
        for (let attempt = 1; ; attempt++) {
          try {
            return await method.apply(target, args);
          } catch (error) {
            const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
            if (code === 404) throw error; // a real answer: there is no such thing
            if (attempt === TRIES) throw new BlastError('NETWORK', `Stellar's server did not answer after ${TRIES} tries (${message}).`, 'Wait a minute and try again.');
            await wait(500 * 2 ** (attempt - 1) * (0.75 + Math.random() / 2));
          }
        }
      };
    },
  });
}

/** Sends real transactions. Locked to testnet: this project must never move real money. */
export class Sender {
  readonly api: rpc.Server;
  /** The last transaction of each account. */
  private readonly last = new Map<string, Promise<unknown>>();

  constructor(readonly network: NetworkConfig) {
    if (network.name !== 'testnet') throw new BlastError('BAD_INPUT', 'Transactions are sent on testnet only.');
    this.api = patient(new rpc.Server(network.rpcUrls[0]!));
  }

  /** Null when there is no such account. `api.getAccount` says "not found" also when the server only had a bad moment. */
  async account(address: string): Promise<Account | null> {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    const { entries: [entry] } = await this.api.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })));
    return entry?.val.type === 'account' ? new Account(address, entry.val.account.seqNum.toString()) : null;
  }

  /** How much play money an account has, in stroops. One XLM is ten million of them. */
  async money(address: string): Promise<bigint> {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    const { entries: [entry] } = await this.api.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })));
    return entry?.val.type === 'account' ? entry.val.account.balance : 0n;
  }

  /** Signs, sends and waits until the network has accepted the transaction. */
  send(signer: Keypair, ...operations: xdr.Operation[]): Promise<Receipt> {
    const now = () => this.sendNow(signer, operations);
    return this.inTurn(signer, () => now().catch(async (error: Error) => {
      // Another tab used the same number, or the server did not know the newest one yet.
      if (error.message.includes('txBadSeq')) await wait(3000);
      // Two witnesses can pass a proposal in the same moment. A failed call changed nothing, so it may go again with a new dry run.
      else if (!(error instanceof Overtaken)) throw error;
      return now();
    }));
  }

  /** Stellar numbers the transactions of an account, so it sends one after the other. */
  private inTurn<T>(signer: Keypair, job: () => Promise<T>): Promise<T> {
    const turn = (this.last.get(signer.publicKey()) ?? Promise.resolve()).then(job);
    this.last.set(signer.publicKey(), turn.catch(() => {}));
    return turn;
  }

  private async sendNow(signer: Keypair, operations: xdr.Operation[]): Promise<Receipt> {
    let tx = this.pack(await this.ready(signer), operations);

    const contractCall = operations.length === 1 && operations[0]!.body.type === 'invokeHostFunction';
    if (contractCall) {
      // The dry run catches every refusal before anything is sent.
      const dry = await this.api.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
      tx = rpc.assembleTransaction(tx, dry).build();
    }
    tx.sign(signer);
    const landed = await this.deliver(tx);
    if (landed.status === rpc.Api.GetTransactionStatus.FAILED) throw new Overtaken(null, `The transaction ${landed.txHash} failed on the network.`);
    return { hash: landed.txHash, value: landed.returnValue ?? null };
  }

  /** The account with its newest number. One that is only a few seconds old may not be visible everywhere yet. */
  private async ready(signer: Keypair): Promise<Account> {
    let account = await this.account(signer.publicKey());
    for (let i = 0; !account && i < 4; i++) {
      await wait(1000);
      account = await this.account(signer.publicKey());
    }
    if (!account) throw new BlastError('NOT_FOUND', `The account ${signer.publicKey()} is not on Stellar's testnet.`, 'Testnet is wiped from time to time. Start again with a new account.');
    return account;
  }

  private pack(account: Account, operations: xdr.Operation[]): Transaction {
    const builder = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: this.network.passphrase });
    for (const operation of operations) builder.addOperation(operation);
    return builder.setTimeout(90).build();
  }

  /** Sends a signed transaction and waits until it is on the ledger. */
  private async deliver(tx: Transaction): Promise<Landed> {
    let sent = await this.api.sendTransaction(tx);
    for (let i = 0; sent.status === 'TRY_AGAIN_LATER' && i < 5; i++) {
      await wait(1500);
      sent = await this.api.sendTransaction(tx);
    }
    // A transaction whose first answer got lost is refused the second time, although it counts.
    const lost = sent.status === 'ERROR' && (await this.api.getTransaction(sent.hash)).status !== rpc.Api.GetTransactionStatus.NOT_FOUND;
    if ((sent.status === 'ERROR' && !lost) || sent.status === 'TRY_AGAIN_LATER') {
      throw new BlastError('NETWORK', `Stellar did not take the transaction: ${sent.errorResult?.result.type ?? sent.status}.`, 'Try again.');
    }
    for (let i = 0; i < 60; i++) {
      await wait(1000);
      const result = await this.api.getTransaction(sent.hash);
      if (result.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return { ...result, txHash: sent.hash };
    }
    throw new BlastError('NETWORK', 'The transaction was sent, but no result came back in time.', `Look it up: ${sent.hash}`);
  }

  /**
   * Sends one call, also when it is going to fail, so that the failure is on the ledger for everybody to see. The first
   * signer pays. `like` tells who has to agree to what, because a dry run that fails can't.
   */
  attempt(signers: [Keypair, ...Keypair[]], call: Call, like?: () => Promise<xdr.SorobanAuthorizationEntry[]>): Promise<Landed> {
    return this.inTurn(signers[0], () => this.attemptNow(signers, call, like));
  }

  private async attemptNow(signers: [Keypair, ...Keypair[]], call: Call, like?: () => Promise<xdr.SorobanAuthorizationEntry[]>): Promise<Landed> {
    const [payer] = signers;
    const account = await this.ready(payer);
    const pack = (contract: string, fn: string, args: xdr.ScVal[], auth?: xdr.SorobanAuthorizationEntry[]) =>
      this.pack(new Account(account.accountId(), account.sequenceNumber()), [Operation.invokeContractFunction({ contract, function: fn, args, ...(auth ? { auth } : {}) })]);
    const ask = (tx: Transaction) => this.api.simulateTransaction(tx, undefined, 'record_allow_nonroot');
    const land = async (tx: Transaction) => { tx.sign(payer); return this.deliver(tx); };

    let tx = pack(call.contract, call.fn, call.args);
    let dry = await ask(tx);
    if (!rpc.Api.isSimulationError(dry)) {
      const agreed = dry.result?.auth ?? [];
      if (agreed.some(signerOf)) {
        const { sequence } = await this.api.getLatestLedger();
        const signed = await Promise.all(agreed.map((entry) => {
          const signer = signers.find((key) => key.publicKey() === signerOf(entry));
          return signer ? authorizeEntry(entry, signer, sequence + 100, this.network.passphrase) : entry;
        }));
        tx = pack(call.contract, call.fn, call.args, signed);
        dry = await this.api.simulateTransaction(tx); // the signatures are records too, and need their place
        if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
      }
      return land(rpc.assembleTransaction(tx, dry).build());
    }

    // A dry run that fails does not say what the call needs. Inside of a runner that forgives failures it does.
    const [runner] = this.network.runners;
    const forgiving = pack(runner!.id, 'exec', runnerArgs(payer.publicKey(), [call], runner!.layout, 1));
    const needs = await ask(forgiving);
    if (rpc.Api.isSimulationError(needs)) throw refusal(needs.error);
    const auth = await like?.().catch(() => null);
    // With one signer the call can go out alone, and the whole transaction fails. With more, the failure stays inside.
    const alone = auth && !auth.some(signerOf);
    const ready = alone ? rpc.assembleTransaction(tx, { ...needs, result: { ...needs.result!, auth } }) : rpc.assembleTransaction(forgiving, needs);
    return land(ready.build());
  }

  /** Who has to agree to what, when `payer` sends this call. Nothing is sent. */
  async agreement(payer: string, { contract, fn, args }: Call): Promise<xdr.SorobanAuthorizationEntry[]> {
    const tx = this.pack(new Account(payer, '0'), [Operation.invokeContractFunction({ contract, function: fn, args })]);
    const dry = await this.api.simulateTransaction(tx, undefined, 'record_allow_nonroot');
    if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
    return dry.result?.auth ?? [];
  }

  /** Asks a contract a question. Nothing is sent. */
  async ask(operation: xdr.Operation, asker: string): Promise<xdr.ScVal> {
    return (await this.tryOut(operation, asker)).value;
  }

  /** Runs a call without sending it, and says who would have to agree to it. */
  async tryOut(operation: xdr.Operation, asker: string): Promise<{ value: xdr.ScVal; signers: string[] }> {
    const tx = new TransactionBuilder(new Account(asker, '0'), { fee: BASE_FEE, networkPassphrase: this.network.passphrase })
      .addOperation(operation).setTimeout(0).build();
    const dry = await this.api.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
    if (!dry.result) throw new BlastError('NETWORK', 'The contract gave no answer.');
    return { value: dry.result.retval, signers: dry.result.auth.map((entry) => signerOf(entry) ?? asker) };
  }
}
