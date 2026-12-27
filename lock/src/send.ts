import { Account, Address, BASE_FEE, Keypair, rpc, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { BlastError, type NetworkConfig } from '@blast-radius/engine';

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

const TRIES = 5;

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function refusal(text: string): Refused {
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const first = /HostError: (Error\([^)]*\))/.exec(text)?.[1] ?? text.split('\n')[0]!.slice(0, 160);
  return new Refused(code ? Number(code) : null, first);
}

/** Who has to agree to a call. Null when that is the account that sends it. */
function signerOf({ credentials }: xdr.SorobanAuthorizationEntry): string | null {
  const who = credentials.type === 'sorobanCredentialsAddress' ? credentials.address
    : credentials.type === 'sorobanCredentialsAddressV2' ? credentials.addressV2
    : credentials.type === 'sorobanCredentialsAddressWithDelegates' ? credentials.addressWithDelegates.addressCredentials
    : null;
  return who && Address.fromScAddress(who.address).toString();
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

  /** Signs, sends and waits until the network has accepted the transaction. Stellar numbers them, so an account sends one after the other. */
  send(signer: Keypair, ...operations: xdr.Operation[]): Promise<Receipt> {
    const now = () => this.sendNow(signer, operations);
    const turn = (this.last.get(signer.publicKey()) ?? Promise.resolve()).then(now).catch(async (error: Error) => {
      // Another tab used the same number, or the server did not know the newest one yet.
      if (error.message.includes('txBadSeq')) await wait(3000);
      // Two witnesses can pass a proposal in the same moment. A failed call changed nothing, so it may go again with a new dry run.
      else if (!(error instanceof Overtaken)) throw error;
      return now();
    });
    this.last.set(signer.publicKey(), turn.catch(() => {}));
    return turn;
  }

  private async sendNow(signer: Keypair, operations: xdr.Operation[]): Promise<Receipt> {
    let account = await this.account(signer.publicKey());
    // An account that is only a few seconds old may not be visible everywhere yet.
    for (let i = 0; !account && i < 4; i++) {
      await wait(1000);
      account = await this.account(signer.publicKey());
    }
    if (!account) throw new BlastError('NOT_FOUND', `The account ${signer.publicKey()} is not on Stellar's testnet.`, 'Testnet is wiped from time to time. Start again with a new account.');
    const builder = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: this.network.passphrase });
    for (const operation of operations) builder.addOperation(operation);
    let tx = builder.setTimeout(90).build();

    const contractCall = operations.length === 1 && operations[0]!.body.type === 'invokeHostFunction';
    if (contractCall) {
      // The dry run catches every refusal before anything is sent.
      const dry = await this.api.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
      tx = rpc.assembleTransaction(tx, dry).build();
    }
    tx.sign(signer);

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
      if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, value: result.returnValue ?? null };
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Overtaken(null, `The transaction ${sent.hash} failed on the network.`);
      }
    }
    throw new BlastError('NETWORK', 'The transaction was sent, but no result came back in time.', `Look it up: ${sent.hash}`);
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
