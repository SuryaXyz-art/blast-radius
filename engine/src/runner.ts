import { Account, Address, Operation, StrKey, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import type { RunnerContract } from './networks.js';
import type { Call } from './types.js';

/**
 * A made-up sender. Simulation needs an address, not a real account, and nobody holds a key for this one,
 * so a transaction built here could never be sent by mistake.
 */
const NOBODY = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

const address = (id: string) => new Address(id).toScVal();

function entry(call: Call, layout: RunnerContract['layout']): xdr.ScVal {
  const fields = [address(call.contract), xdr.ScVal.scvSymbol(call.fn), xdr.ScVal.scvVec(call.args)];
  // The last flag is "may fail". We never allow it: a failure is the answer we are looking for.
  if (layout === 'router-v1') fields.push(xdr.ScVal.scvBool(false));
  return xdr.ScVal.scvVec(fields);
}

/** Packs several calls into one transaction that runs them in order, all or nothing. */
export function bundle(calls: Call[], runner: RunnerContract, passphrase: string): Transaction {
  return new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: runner.id,
        function: 'exec',
        args: [address(NOBODY), xdr.ScVal.scvVec(calls.map((call) => entry(call, runner.layout)))],
      }),
    )
    .setTimeout(0)
    .build();
}
