import { Address, Asset, hash, StrKey, xdr } from '@stellar/stellar-sdk';
import { BlastError, together, type NetworkConfig, type Touched } from '@blast-radius/engine';
import { bytes, DEPLOYED, hex } from '@blast-radius/lock';
import { readdress, type Moves } from './readdress.js';

/** Calls that can share one set of copies, because none of them notices what the others do. */
export interface Scene {
  /** Places in the test plan. */
  tests: number[];
  touched: Touched;
}

const meets = (a: ReadonlySet<string>, b: { has(name: string): boolean }) => [...a].some((name) => b.has(name));

/**
 * Every call must start with the data of today. In reality one transaction changes what the next one finds, so calls that
 * share a record get copies of their own. Questions change nothing, so all of them share the first scene.
 */
export function intoScenes(calls: Touched[]): Scene[] {
  const questions = calls.flatMap(({ writes }, i) => (writes.size === 0 ? [i] : []));
  const scenes: Scene[] = [];
  calls.forEach((call, i) => {
    if (call.writes.size === 0) return;
    const free = scenes.find(({ touched }) => !meets(call.writes, touched.keys) && !meets(touched.writes, call.keys));
    if (free) Object.assign(free, { tests: [...free.tests, i], touched: together(free.touched, call) });
    else scenes.push({ tests: [i], touched: call });
  });
  return questions.length > 0 ? [{ tests: questions, touched: together(...questions.map((i) => calls[i]!)) }, ...scenes] : scenes;
}

type Pair = [key: xdr.ScVal, value: xdr.ScVal];

/** What the network keeps for a contract, as far as the tested calls need it. */
interface Original {
  /** Fingerprint of the code that its copy gets. */
  code: string;
  instance: Pair[];
  persistent: Pair[];
  temporary: Pair[];
}

export type Records = ReadonlyMap<string, xdr.LedgerEntryData>;

const contractOf = (address: xdr.ScAddress) => Address.fromScAddress(address).toString();

/** Every contract that takes part in a scene. */
export function contractsIn({ keys }: Touched): string[] {
  return [...keys.values()].flatMap((key) =>
    (key.type === 'contractData' && key.contractData.key.type === 'scvLedgerKeyContractInstance' ? [contractOf(key.contractData.contract)] : []));
}

const text = (value: string) => xdr.ScVal.scvSymbol(value);
const map = (entries: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.entries(entries).map(([key, val]) => new xdr.ScMapEntry({ key: text(key), val })));
const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: n }));

/** How `coin` remembers the money of somebody. Stellar's own asset contract uses the same shape. */
const savings = (owner: string, amount: bigint, authorized = true): Pair => [
  xdr.ScVal.scvVec([text('Balance'), new Address(owner).toScVal()]),
  map({ amount: i128(amount), authorized: xdr.ScVal.scvBool(authorized), clawback: xdr.ScVal.scvBool(false) }),
];

/** The network keeps the money of accounts outside of the asset contract. A copy needs it inside. */
function moneyOfAccounts(asset: string, { keys }: Touched, records: Records, network: NetworkConfig): Pair[] {
  const native = Asset.native().contractId(network.passphrase);
  return [...keys.keys()].flatMap((name): Pair[] => {
    const record = records.get(name);
    if (record?.type === 'account' && asset === native) return [savings(accountOf(record.account.accountId), record.account.balance)];
    if (record?.type !== 'trustline') return [];
    const { asset: line, accountId, balance, flags } = record.trustLine;
    if (line.type === 'assetTypePoolShare' || Asset.fromOperation(line as xdr.Asset).contractId(network.passphrase) !== asset) return [];
    return [savings(accountOf(accountId), balance, (flags & 1) === 1)];
  });
}

const accountOf = (id: xdr.AccountId) => StrKey.encodeEd25519PublicKey(id.ed25519.value);

function originalOf(id: string, touched: Touched, records: Records, network: NetworkConfig): Original | null {
  const found: Original = { code: '', instance: [], persistent: [], temporary: [] };
  let asset = false;
  for (const name of touched.keys.keys()) {
    const record = records.get(name);
    if (record?.type !== 'contractData' || contractOf(record.contractData.contract) !== id) continue;
    const { key, val, durability } = record.contractData;
    if (val.type === 'scvContractInstance') {
      const { executable, storage } = val.instance;
      if (executable.type === 'contractExecutableExternalRef') {
        throw new BlastError('NOT_UPGRADEABLE', 'One of the contracts takes its code from another contract (a Protocol 28 fleet). Copying a fleet is not supported yet.');
      }
      asset = executable.type === 'contractExecutableStellarAsset';
      found.code = executable.type === 'contractExecutableWasm' ? hex(executable.wasmHash.value) : DEPLOYED.codes.coin;
      found.instance = (storage ?? []).map((entry): Pair => [entry.key, entry.val]);
    } else {
      found[durability.name === 'temporary' ? 'temporary' : 'persistent'].push([key, val]);
    }
  }
  if (asset) found.persistent.push(...moneyOfAccounts(id, touched, records, network));
  return found.code ? found : null;
}

/** The address that a new contract gets from the workshop. It depends only on the salt. */
export function addressFrom(salt: Uint8Array, passphrase: string): string {
  const from = new xdr.ContractIdPreimageFromAddress({ address: new Address(DEPLOYED.workshop).toScAddress(), salt });
  return StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(new TextEncoder().encode(passphrase)), contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(from),
  })).toXdr()));
}

/** An order for the workshop: make a copy of this contract. */
export interface Blueprint {
  original: string;
  order: xdr.ScVal;
  /** In bytes. */
  size: number;
  /** How many records the copy starts with. */
  records: number;
}

/** One set of copies: all contracts of a scene, with new addresses that already know each other. */
export interface CopySet {
  moves: Moves;
  blueprints: Blueprint[];
}

/** `people` are the accounts that play the real ones, because nobody can sign for a stranger. */
export function copySet(scene: Scene, records: Records, people: Moves, from: NetworkConfig, passphrase: string): CopySet {
  const originals = contractsIn(scene.touched).flatMap((id) => {
    // The admin of a contract is often a contract too. The network looks at it, but here an account plays its part.
    const original = people.has(id) ? null : originalOf(id, scene.touched, records, from);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    return original ? [{ id, original, salt }] : [];
  });
  const moves = new Map(people);
  for (const { id, salt } of originals) moves.set(id, addressFrom(salt, passphrase));
  const pairs = (list: Pair[]) => xdr.ScVal.scvVec(list.map((pair) => xdr.ScVal.scvVec(pair.map((value) => readdress(value, moves)))));
  return {
    moves,
    blueprints: originals.map(({ id, original, salt }) => {
      const order = map({
        code: xdr.ScVal.scvBytes(bytes(original.code)), instance: pairs(original.instance), persistent: pairs(original.persistent),
        salt: xdr.ScVal.scvBytes(salt), temporary: pairs(original.temporary),
      });
      return { original: id, order, size: order.toXdr().length, records: 1 + original.persistent.length + original.temporary.length };
    }),
  };
}
