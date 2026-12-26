import { Address, StrKey, type xdr } from '@stellar/stellar-sdk';
import type { RootCall } from './gateway.js';
import type { ContractSpec } from './spec.js';
import type { Call, TestCase } from './types.js';

export function callKey(call: Call): string {
  return [call.contract, call.fn, ...call.args.map((a) => a.toXdr('base64'))].join('|');
}

/** Real calls grouped by app and function, newest first, without repeats. */
export function groupRealCalls(calls: RootCall[], skip: (call: Call) => boolean): TestCase[][] {
  const seen = new Set<string>();
  const groups = new Map<string, TestCase[]>();
  for (const { call, txHash, ledger } of calls) {
    const key = callKey(call);
    if (seen.has(key) || skip(call)) continue;
    seen.add(key);
    const group = `${call.contract}|${call.fn}`;
    const list = groups.get(group) ?? [];
    list.push({ id: '', call, source: { kind: 'real', txHash, ledger } });
    groups.set(group, list);
  }
  return [...groups.values()];
}

function addressesIn(value: xdr.ScVal): string[] {
  if (value.type === 'scvAddress') {
    const id = Address.fromScVal(value).toString();
    return StrKey.isValidEd25519PublicKey(id) || StrKey.isValidContract(id) ? [id] : [];
  }
  if (value.type === 'scvVec') return (value.vec ?? []).flatMap(addressesIn);
  if (value.type === 'scvMap') return (value.map ?? []).flatMap((e) => addressesIn(e.val));
  return [];
}

/** People and apps that really used the contract. Their balances are the ones worth checking. */
export function knownUsers(calls: RootCall[], contract: string): string[] {
  const straight = calls.filter((c) => c.call.contract === contract);
  const through = calls.filter((c) => c.call.contract !== contract);
  const users = new Set<string>();
  for (const c of straight) for (const id of c.call.args.flatMap(addressesIn)) users.add(id);
  for (const c of through) users.add(c.call.contract);
  for (const c of [...straight, ...through]) if (c.account) users.add(c.account);
  users.delete(contract);
  return [...users];
}

/**
 * Suggests questions to ask the contract, such as `total_supply()` or `balance(user)`.
 * These are only candidates: the engine drops every one that turns out to save data.
 */
export function suggestReads(contract: string, spec: ContractSpec, users: string[], upgradeFn: string, max: number): TestCase[] {
  const plain: TestCase[] = [];
  const perUser: TestCase[] = [];
  const add = (list: TestCase[], fn: string, args: xdr.ScVal[]) =>
    list.push({ id: '', call: { contract, fn, args }, source: { kind: 'read' } });

  for (const f of spec.functions.values()) {
    if (f.name.startsWith('__') || f.name === upgradeFn || f.output === 'Void') continue;
    if (f.inputs.length === 0) add(plain, f.name, []);
    else if (f.inputs.length === 1 && f.inputs[0] === 'Address') {
      for (const user of users.slice(0, 3)) add(perUser, f.name, [new Address(user).toScVal()]);
    }
  }
  // Questions about a user find lost records, so they get at least half of the room.
  const half = Math.ceil(max / 2);
  const userShare = perUser.slice(0, Math.max(half, max - plain.length));
  return [...userShare, ...plain.slice(0, max - userShare.length)];
}
