import { hash, Operation, xdr, type Keypair } from '@stellar/stellar-sdk';
import { BlastError, type Gateway, type Touched } from '@blast-radius/engine';
import { bytes, hex, type Sender } from '@blast-radius/lock';

/** Which of these codes are on testnet? */
async function codesOn(sender: Sender, fingerprints: string[]): Promise<Set<string>> {
  const keys = fingerprints.map((code) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: new xdr.Hash(bytes(code)) })));
  const { entries } = await sender.api.getLedgerEntries(...keys);
  return new Set(entries.flatMap(({ key }) => (key.type === 'contractCode' ? [hex(key.contractCode.hash.value)] : [])));
}

/** Puts the code of a file on testnet, if it is not there yet. This changes no contract. */
export async function upload(sender: Sender, payer: Keypair, wasm: Uint8Array): Promise<{ code: string; tx: string | null }> {
  if (![0x00, 0x61, 0x73, 0x6d].every((byte, i) => wasm[i] === byte)) throw new BlastError('BAD_INPUT', 'This file is not a compiled contract.', 'It must be the .wasm file that "stellar contract build" makes.');
  const code = hex(hash(wasm));
  const there = (await codesOn(sender, [code])).has(code);
  return { code, tx: there ? null : (await sender.send(payer, Operation.uploadContractWasm({ wasm }))).hash };
}

/** Code that is on the other network, but not on testnet yet. */
export async function missingCode({ keys }: Touched, gateway: Gateway, sender: Sender): Promise<Uint8Array[]> {
  const wanted = [...keys.values()].flatMap((key) => (key.type === 'contractCode' ? [hex(key.contractCode.hash.value)] : []));
  const there = await codesOn(sender, wanted);
  return Promise.all(wanted.filter((fingerprint) => !there.has(fingerprint)).map(async (fingerprint) => {
    const code = await gateway.code(fingerprint);
    if (!code) throw new BlastError('NOT_FOUND', `The code ${fingerprint} is not on the network any more.`);
    return code;
  }));
}
