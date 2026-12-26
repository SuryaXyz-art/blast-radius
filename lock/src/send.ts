import { Account, BASE_FEE, rpc, TransactionBuilder, type Keypair, type xdr } from '@stellar/stellar-sdk';
import { BlastError, type NetworkConfig } from '@blast-radius/engine';

/** A contract said no. `code` is its own error number. */
export class Refused extends Error {
  constructor(readonly code: number | null, message: string) {
    super(message);
    this.name = 'Refused';
  }
}

export interface Receipt {
  hash: string;
  value: xdr.ScVal | null;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function refusal(text: string): Refused {
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  const first = /HostError: (Error\([^)]*\))/.exec(text)?.[1] ?? text.split('\n')[0]!.slice(0, 160);
  return new Refused(code ? Number(code) : null, first);
}

/** Sends real transactions. Locked to testnet: this project must never move real money. */
export class Sender {
  readonly api: rpc.Server;

  constructor(readonly network: NetworkConfig) {
    if (network.name !== 'testnet') throw new BlastError('BAD_INPUT', 'Transactions are sent on testnet only.');
    this.api = new rpc.Server(network.rpcUrls[0]!);
  }

  /** Signs, sends and waits until the network has accepted the transaction. */
  async send(signer: Keypair, ...operations: xdr.Operation[]): Promise<Receipt> {
    const account = await this.api.getAccount(signer.publicKey());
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
    if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
      throw new BlastError('NETWORK', `Stellar did not take the transaction: ${sent.errorResult?.result.type ?? sent.status}.`, 'Try again.');
    }
    for (let i = 0; i < 60; i++) {
      await wait(1000);
      const result = await this.api.getTransaction(sent.hash);
      if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, value: result.returnValue ?? null };
      if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Refused(null, `The transaction ${sent.hash} failed on the network.`);
      }
    }
    throw new BlastError('NETWORK', 'The transaction was sent, but no result came back in time.', `Look it up: ${sent.hash}`);
  }

  /** Asks a contract a question. Nothing is sent. */
  async ask(operation: xdr.Operation, asker: string): Promise<xdr.ScVal> {
    const tx = new TransactionBuilder(new Account(asker, '0'), { fee: BASE_FEE, networkPassphrase: this.network.passphrase })
      .addOperation(operation).setTimeout(0).build();
    const dry = await this.api.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(dry)) throw refusal(dry.error);
    if (!dry.result) throw new BlastError('NETWORK', 'The contract gave no answer.');
    return dry.result.retval;
  }
}
