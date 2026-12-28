import { Address, Asset, Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { TESTNET, type Touched } from '@blast-radius/engine';
import { DEPLOYED, Refused } from '@blast-radius/lock';
import { addressFrom, compareKeys, copySet, inParts, intoScenes, readdress, type Records } from '../src/index.js';
import recorded from './real-run.json' with { type: 'json' };

const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const addr = (a: string) => new Address(a).toScVal();
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const vec = (...items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
const map = (...entries: [xdr.ScVal, xdr.ScVal][]) => xdr.ScVal.scvMap(entries.map(([key, val]) => new xdr.ScMapEntry({ key, val })));
const text = (value: xdr.ScVal) => value.toXdr('base64');

describe('new addresses in old data', () => {
  it('reaches every corner of a value and leaves the rest alone', () => {
    const value = (a: string) => vec(addr(a), map([sym('owner'), vec(addr(a), u32(7))]), addr(id(9)));
    expect(text(readdress(value(id(1)), new Map([[id(1), id(5)]])))).toBe(text(value(id(5))));
  });
  it('puts a map in order again, because Stellar refuses it otherwise', () => {
    const moved = readdress(map([addr(id(1)), u32(1)], [addr(id(2)), u32(2)]), new Map([[id(1), id(8)]]));
    expect(text(moved)).toBe(text(map([addr(id(2)), u32(2)], [addr(id(8)), u32(1)])));
  });
  it('knows the order of the network', () => {
    const i128 = (n: bigint) => xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: n < 0n ? -1n : 0n, lo: BigInt.asUintN(64, n) }));
    const inOrder = [
      u32(2), u32(300), i128(-5n), i128(3n), i128(200n), xdr.ScVal.scvBytes(new Uint8Array([1])), xdr.ScVal.scvBytes(new Uint8Array([1, 0])), xdr.ScVal.scvBytes(new Uint8Array([2])),
      sym('Admin'), sym('Balance'), sym('Balances'), sym('a'), vec(sym('A')), vec(sym('A'), u32(1)), vec(sym('B')),
      addr(Keypair.random().publicKey()), addr(id(1)), addr(id(2)),
    ];
    expect([...inOrder].reverse().sort(compareKeys).map(text)).toEqual(inOrder.map(text));
  });
});

const touched = (keys: string, writes = ''): Touched =>
  ({ keys: new Map([...keys].map((k) => [k, null as unknown as xdr.LedgerKey])), writes: new Set(writes), signers: new Set() });

describe('scenes', () => {
  it('ask all questions at the same copies', () => {
    expect(intoScenes([touched('ab'), touched('bc')]).map((s) => s.tests)).toEqual([[0, 1]]);
  });
  it('never let a call find what another one has changed', () => {
    const calls = [touched('ab', 'a'), touched('ac', 'c'), touched('a'), touched('de', 'd'), touched('af', 'f')];
    expect(intoScenes(calls).map((s) => s.tests)).toEqual([[2], [0, 3], [1, 4]]);
  });
});

describe('a copy', () => {
  it('has the address that the network really gave it', () => {
    const addresses = new Set(recorded.copies.flatMap(({ old, new: now }) => [old, now]));
    const calculated = recorded.salts.map((salt) => addressFrom(Uint8Array.from(Buffer.from(salt, 'hex')), TESTNET.passphrase));
    expect(new Set(calculated)).toEqual(addresses);
  });

  const [vault, person, stranger] = [id(1), Keypair.random().publicKey(), Keypair.random().publicKey()];
  const stand = Keypair.random().publicKey();
  const xlm = Asset.native().contractId(TESTNET.passphrase);
  const persistent = xdr.ContractDataDurability.persistent;
  const contractKey = (contract: string, key: xdr.ScVal) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: persistent }));
  const contractRecord = (contract: string, key: xdr.ScVal, val: xdr.ScVal) => xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
    ext: xdr.ExtensionPoint.v0(), contract: new Address(contract).toScAddress(), key, durability: persistent, val,
  }));
  const instance = (executable: xdr.ContractExecutable, storage: [xdr.ScVal, xdr.ScVal][]) =>
    xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: storage.map(([key, val]) => new xdr.ScMapEntry({ key, val })) }));
  const home = xdr.ScVal.scvLedgerKeyContractInstance();
  const accountKey = (who: string) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(who).xdrPublicKey() }));
  const field = (order: xdr.ScVal, name: string) => (order.type === 'scvMap' ? order.map ?? [] : []).find(({ key }) => key.type === 'scvSymbol' && key.sym.toString() === name)!.val;

  function set(list: [xdr.LedgerKey, xdr.LedgerEntryData | null][]) {
    const keys = new Map(list.map(([key]) => [key.toXdr('base64'), key]));
    const records: Records = new Map(list.flatMap(([key, val]) => (val ? [[key.toXdr('base64'), val] as const] : [])));
    return copySet({ tests: [0], touched: { keys, writes: new Set(), signers: new Set([person]) } }, records, new Map([[person, stand]]), TESTNET, TESTNET.passphrase);
  }
  const codeHash = new Uint8Array(32).fill(3);
  const vaultHome = contractRecord(vault, home, instance(xdr.ContractExecutable.contractExecutableWasm(new xdr.Hash(codeHash)), [[sym('Admin'), addr(person)], [sym('Token'), addr(xlm)]]));

  it('has the same code and data, but knows the new addresses', () => {
    const saved = [vec(sym('Shares'), addr(person)), vec(sym('Shares'), addr(stranger))];
    const { moves, blueprints } = set([
      [contractKey(vault, home), vaultHome],
      ...saved.map((key, i): [xdr.LedgerKey, xdr.LedgerEntryData] => [contractKey(vault, key), contractRecord(vault, key, u32(i))]),
      [contractKey(vault, sym('Missing')), null],
    ]);
    expect(blueprints).toMatchObject([{ original: vault, records: 3 }]);
    const { order } = blueprints[0]!;
    expect(text(field(order, 'code'))).toBe(text(xdr.ScVal.scvBytes(codeHash)));
    expect(text(field(order, 'instance'))).toBe(text(vec(vec(sym('Admin'), addr(stand)), vec(sym('Token'), addr(xlm)))));
    expect(text(field(order, 'persistent'))).toBe(text(vec(vec(vec(sym('Shares'), addr(stand)), u32(0)), vec(vec(sym('Shares'), addr(stranger)), u32(1)))));
    expect(moves.get(person)).toBe(stand);
    expect(moves.get(vault)).toMatch(/^C/);
  });

  it('of XLM gets the coin contract, with the money that people really have', () => {
    const account = { type: 'account', account: { accountId: Keypair.fromPublicKey(person).xdrPublicKey(), balance: 70_000_000n } } as unknown as xdr.LedgerEntryData;
    const { blueprints } = set([
      [contractKey(xlm, home), contractRecord(xlm, home, instance(xdr.ContractExecutable.contractExecutableStellarAsset(), []))],
      [accountKey(person), account],
    ]);
    const { order } = blueprints[0]!;
    expect(text(field(order, 'code'))).toBe(text(xdr.ScVal.scvBytes(Uint8Array.from(Buffer.from(DEPLOYED.codes.coin, 'hex')))));
    const savings = map([sym('amount'), xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: 70_000_000n }))], [sym('authorized'), xdr.ScVal.scvBool(true)], [sym('clawback'), xdr.ScVal.scvBool(false)]);
    expect(text(field(order, 'persistent'))).toBe(text(vec(vec(vec(sym('Balance'), addr(stand)), savings))));
  });

  it('is not made of a contract that only signs: an account plays its part', () => {
    const { blueprints } = copySet(
      { tests: [0], touched: { keys: new Map([[contractKey(vault, home).toXdr('base64'), contractKey(vault, home)]]), writes: new Set(), signers: new Set([vault]) } },
      new Map([[contractKey(vault, home).toXdr('base64'), vaultHome]]), new Map([[vault, stand]]), TESTNET, TESTNET.passphrase,
    );
    expect(blueprints).toEqual([]);
  });
});

describe('a long list', () => {
  it('goes out in as few transactions as possible, in order', async () => {
    const send = vi.fn(async (part: number[]) => part.join(''));
    expect(await inParts([1, 2, 3, 4, 5], (n) => (n === 4 ? 0.9 : 0.3), send)).toEqual(['123', '4', '5']);
  });
  it('is cut in halves when the network says that it is too much', async () => {
    const send = async (part: number[]) => { if (part.length > 2) throw new Refused(null, 'too much'); return part.join(''); };
    expect(await inParts([1, 2, 3, 4, 5], () => 0.1, send)).toEqual(['12', '3', '45']);
    await expect(inParts([1], () => 1, async () => { throw new Refused(7, 'no'); })).rejects.toMatchObject({ code: 7 });
  });
  it('is not sent again when the network had a problem, because the first try may count', async () => {
    const send = vi.fn(async () => { throw new Error('no answer'); });
    await expect(inParts([1, 2], () => 0.1, send)).rejects.toThrow('no answer');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
