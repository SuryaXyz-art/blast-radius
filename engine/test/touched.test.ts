import { Address, xdr } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { whatIsTouched } from '../src/index.js';
import { saved } from '../src/report.js';
import { account, codeWith, FakeChain, hashOf, id, NETWORK, TARGET } from './fake-chain.js';

const [oldCode, newCode] = [codeWith({ upgrade: [['Hash']] }), codeWith({ upgrade: [['Hash']], more: [[]] })];
const record = (name: string, contract = TARGET) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvSymbol(name), durability: xdr.ContractDataDurability.persistent,
}));
const names = (keys: Iterable<string>) => [...keys].map((key) => {
  const it = xdr.LedgerKey.fromXdr(key, 'base64');
  return it.type === 'contractData' && it.contractData.key.type === 'scvSymbol' ? it.contractData.key.sym.toString() : it.type;
}).sort();
const upgrade = [saved({ contract: TARGET, fn: 'upgrade', args: [xdr.ScVal.scvBytes(Uint8Array.from(Buffer.from(hashOf(newCode), 'hex')))] })];
const call = (fn: string) => ({ ...saved({ contract: id(2), fn, args: [] }), source: { kind: 'app' as const } }) as never;

it('finds the records that the old code or the new code needs, and who has to sign, also when the call fails', async () => {
  const chain = new FakeChain(oldCode, (code) => (code === hashOf(oldCode)
    ? { touches: { reads: [record('price')], writes: [record('balance')], signers: [account(3)] } }
    : { touches: { reads: [record('newPrice')] }, error: { contract: TARGET, code: 1 } }));
  chain.upload(newCode);
  chain.forgiving = true;
  const { calls: [touched] } = await whatIsTouched(chain, NETWORK, { upgrade, plan: [call('buy')] });
  expect(names(touched!.keys.keys())).toEqual(['balance', 'newPrice', 'price']);
  expect(names(touched!.writes)).toEqual(['balance']);
  expect([...touched!.signers]).toEqual([account(3)]);
});
