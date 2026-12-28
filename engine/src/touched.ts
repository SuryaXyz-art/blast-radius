import { Address, xdr } from '@stellar/stellar-sdk';
import { pickRunner } from './crash-test.js';
import { BlastError } from './errors.js';
import type { Gateway } from './gateway.js';
import type { NetworkConfig } from './networks.js';
import { loaded } from './report.js';
import { bundle } from './runner.js';
import type { Call, Report } from './types.js';

/** Everything that some calls need from the network. A copy with these records behaves like the original. */
export interface Touched {
  /** Records by their key as base64 XDR. Also those that do not exist, because new code may look for them. */
  keys: Map<string, xdr.LedgerKey>;
  /** Keys of the records that change. */
  writes: Set<string>;
  /** Everybody who has to agree. */
  signers: Set<string>;
}

/** Who has to agree to a call. Null when that is the account that sends it. */
export function signerOf({ credentials }: xdr.SorobanAuthorizationEntry): string | null {
  const who = credentials.type === 'sorobanCredentialsAddress' ? credentials.address
    : credentials.type === 'sorobanCredentialsAddressV2' ? credentials.addressV2
    : credentials.type === 'sorobanCredentialsAddressWithDelegates' ? credentials.addressWithDelegates.addressCredentials
    : null;
  return who && Address.fromScAddress(who.address).toString();
}

const nothing = (): Touched => ({ keys: new Map(), writes: new Set(), signers: new Set() });

/** Everything of both. */
export function together(...parts: Touched[]): Touched {
  const all = nothing();
  for (const { keys, writes, signers } of parts) {
    for (const [name, key] of keys) all.keys.set(name, key);
    for (const name of writes) all.writes.add(name);
    for (const id of signers) all.signers.add(id);
  }
  return all;
}

/** One-time numbers belong to a signature, not to a contract. */
const isOneTime = (key: xdr.LedgerKey) => key.type === 'contractData' && key.contractData.key.type === 'scvLedgerKeyNonce';

/**
 * Finds out what the upgrade and every tested call touch on the live network, with the old code and with the new code.
 * It only asks questions, so it works on mainnet too. A call that does not work any more gives null.
 */
export async function whatIsTouched(gateway: Gateway, network: NetworkConfig, report: Pick<Report, 'upgrade' | 'plan'>): Promise<{ upgrade: Touched; calls: (Touched | null)[] }> {
  const { runner, spare } = await pickRunner(gateway, network);
  const upgrade = report.upgrade.map(loaded);
  const run = async (before: Call[], call: Call | null, lane: number): Promise<Touched> => {
    const by = call?.contract === runner.id && spare ? spare : runner;
    const answer = await gateway.simulate(bundle(call ? [...before, call] : before, by, network.passphrase, call ? 1 : 0), lane);
    if ('error' in answer) throw new BlastError('SWAP_REFUSED', `The live data can not be copied for ${call?.fn ?? 'the upgrade'}: ${answer.error.split('\n')[0]}`);
    const [reads, writes] = [answer.transactionData.getReadOnly(), answer.transactionData.getReadWrite()];
    const helper = new Set([by.id]);
    const ours = (key: xdr.LedgerKey) => key.type === 'contractData' && helper.has(Address.fromScAddress(key.contractData.contract).toString());
    const all = nothing();
    for (const key of [...reads, ...writes]) if (!isOneTime(key) && !ours(key)) all.keys.set(key.toXdr('base64'), key);
    for (const key of writes) if (!isOneTime(key)) all.writes.add(key.toXdr('base64'));
    for (const entry of answer.result?.auth ?? []) {
      const id = signerOf(entry);
      if (id) all.signers.add(id);
    }
    return all;
  };
  const swap = await run(upgrade, null, 0);
  const calls = await Promise.all(report.plan.map(async (item, i) => {
    const call = loaded(item);
    try {
      const [old, now] = await Promise.all([run([], call, i), run(upgrade, call, i)]);
      const all = together(old, now);
      // The upgrade writes and signs too, but that is not the work of this call.
      for (const name of swap.writes) if (!old.writes.has(name)) all.writes.delete(name);
      for (const id of swap.signers) if (!old.signers.has(id)) all.signers.delete(id);
      return all;
    } catch (error) {
      if (error instanceof BlastError && error.code === 'SWAP_REFUSED') return null;
      throw error;
    }
  }));
  return { upgrade: swap, calls };
}
