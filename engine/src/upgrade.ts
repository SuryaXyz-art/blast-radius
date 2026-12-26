import { Address, xdr } from '@stellar/stellar-sdk';
import { BlastError } from './errors.js';
import { fromHex, type ContractState } from './gateway.js';
import type { ContractSpec } from './spec.js';
import type { Call, FunctionShape, RunResult } from './types.js';

/** Builds the call that replaces the contract's code with `codeHash`. */
export type UpgradeBuilder = (codeHash: string) => Call;

export function upgradeBuilder(contract: string, fn: FunctionShape, operator: string | null): UpgradeBuilder {
  return (codeHash) => ({
    contract,
    fn: fn.name,
    args: fn.inputs.map((type) => {
      if (type !== 'Address') return xdr.ScVal.scvBytes(fromHex(codeHash));
      if (!operator) {
        throw new BlastError(
          'SWAP_REFUSED',
          `"${fn.name}" needs the address of the person who upgrades, and the contract does not say who that is.`,
          'Pass it with --operator.',
        );
      }
      return new Address(operator).toScVal();
    }),
  });
}

const ADMIN_READS = ['get_admin', 'admin', 'get_owner', 'owner'];

function asAddress(value: xdr.ScVal | undefined): string | null {
  return value?.type === 'scvAddress' ? Address.fromScVal(value).toString() : null;
}

/** Everyone who may be allowed to upgrade: asked from the contract first, then read from its storage. */
export async function findOperators(
  contract: string,
  spec: ContractSpec,
  state: ContractState,
  ask: (call: Call) => Promise<RunResult>,
): Promise<string[]> {
  const found = new Set<string>();
  const reads = ADMIN_READS.filter((name) => spec.functions.get(name)?.inputs.length === 0);
  for (const run of await Promise.all(reads.map((fn) => ask({ contract, fn, args: [] })))) {
    const id = run.value ? asAddress(xdr.ScVal.fromXdr(run.value, 'base64')) : null;
    if (id) found.add(id);
  }
  for (const { key, val } of state.storage) {
    const label = key.type === 'scvVec' ? key.vec?.[0] : key;
    const name = label?.type === 'scvSymbol' ? label.sym.toString() : label?.type === 'scvString' ? label.str.toString() : '';
    const id = /admin|owner/i.test(name) && !/pending|new/i.test(name) ? asAddress(val) : null;
    if (id) found.add(id);
  }
  return [...found];
}
