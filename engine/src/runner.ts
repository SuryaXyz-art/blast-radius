import { Account, Address, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import type { RunnerContract } from './networks.js';
import type { Call } from './types.js';

/**
 * A made-up sender. Simulation needs an address, not a real account, and nobody holds a key for this one,
 * so a transaction built here could never be sent by mistake.
 */
const NOBODY = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

const address = (id: string) => new Address(id).toScVal();

function entry(call: Call, layout: RunnerContract['layout'], mayFail: boolean): xdr.ScVal {
  const fields = [address(call.contract), xdr.ScVal.scvSymbol(call.fn), xdr.ScVal.scvVec(call.args)];
  if (layout === 'router-v1') fields.push(xdr.ScVal.scvBool(mayFail));
  return xdr.ScVal.scvVec(fields);
}

/** The arguments for a runner that makes several calls in order. The last ones, counted by `mayFail`, do not stop the others. */
export function runnerArgs(sender: string, calls: Call[], layout: RunnerContract['layout'], mayFail = 0): xdr.ScVal[] {
  return [address(sender), xdr.ScVal.scvVec(calls.map((call, i) => entry(call, layout, i >= calls.length - mayFail)))];
}

/**
 * Packs several calls into one transaction that runs them in order. Normally it is all or nothing: a failure is the
 * answer that a test is looking for.
 */
export function bundle(calls: Call[], runner: RunnerContract, passphrase: string, mayFail = 0): Transaction {
  return new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: runner.id, function: 'exec', args: runnerArgs(NOBODY, calls, runner.layout, mayFail) }))
    .setTimeout(0)
    .build();
}
