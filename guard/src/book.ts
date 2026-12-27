import { Address, hash, Keypair, Operation, scValToNative, StrKey, xdr } from '@stellar/stellar-sdk';
import { BlastError } from '@blast-radius/engine';
import { bytes, DEPLOYED, Refused, type Receipt, type Sender } from '@blast-radius/lock';

/** One change of a project: from one version of all its files to the next one. */
export interface Step {
  /** GitHub's number for the repository. It stays the same after a rename. */
  project: number;
  /** Git's fingerprint (tree hash) of the old version. */
  from: string;
  /** The same for the new version. */
  to: string;
}

export interface Approval {
  at: Date;
  signature: Uint8Array;
}

const concat = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};
const text = (value: string) => new TextEncoder().encode(value);

/** The 32 bytes that the board signs for a step. Built like `digest_of` in contracts/book/src/lib.rs. */
export function stepDigest(passphrase: string, book: string, { project, from, to }: Step): Uint8Array {
  const number = new Uint8Array(8);
  new DataView(number.buffer).setBigUint64(0, BigInt(project));
  return hash(concat(text('blast_radius_github_v1'), hash(text(passphrase)), StrKey.decodeContract(book), number, bytes(from), bytes(to)));
}

/** The approval book of one board, on Stellar. */
export class Book {
  private key: Uint8Array | null = null;

  constructor(private readonly sender: Sender, readonly id: string) {}

  /** Opens a new book. Only this board can ever write in it. */
  static async create(sender: Sender, payer: Keypair, board: Uint8Array): Promise<{ book: Book; receipt: Receipt }> {
    const receipt = await sender.send(payer, Operation.createCustomContract({
      address: new Address(payer.publicKey()), wasmHash: bytes(DEPLOYED.codes.book) as never, constructorArgs: [xdr.ScVal.scvBytes(board)],
      salt: crypto.getRandomValues(new Uint8Array(32)) as never,
    }));
    const book = new Book(sender, scValToNative(receipt.value!) as string);
    book.key = board; // another server of Stellar may need a few seconds to know the new book
    return { book, receipt };
  }

  /** Public key of the only board that can approve here. */
  async board(): Promise<Uint8Array> {
    return this.key ??= scValToNative(await this.sender.ask(this.call('board'), NOBODY).catch((error: Error) => {
      if (!(error instanceof Refused)) throw error;
      throw new BlastError('NOT_FOUND', 'This approval book is not on Stellar.', 'Testnet is wiped from time to time, and then every project needs a new book.');
    })) as Uint8Array;
  }

  digest(step: Step): Uint8Array {
    return stepDigest(this.sender.network.passphrase, this.id, step);
  }

  /** Looks up many steps at once. Every signature is checked here, so a dishonest server can't invent an approval. */
  async approvals(steps: Step[]): Promise<(Approval | null)[]> {
    if (steps.length === 0) return [];
    const board = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(await this.board() as never));
    const places = steps.map((step) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: new Address(this.id).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Step'), xdr.ScVal.scvBytes(this.digest(step))]),
      durability: xdr.ContractDataDurability.persistent,
    })));
    const names = places.map((place) => place.toXdr('base64'));
    // A change that was taken back and came in again is the same step twice. Stellar refuses a question that names an entry twice.
    const { entries } = await this.sender.api.getLedgerEntries(...new Map(names.map((name, i) => [name, places[i]!])).values());
    const found = new Map(entries.map((entry) => [entry.key.toXdr('base64'), entry.val]));
    return steps.map((step, i) => {
      const data = found.get(names[i]!);
      if (data?.type !== 'contractData') return null;
      const { at, signature } = scValToNative(data.contractData.val) as { at: bigint; signature: Uint8Array };
      return board.verify(this.digest(step) as never, signature as never) ? { at: new Date(Number(at) * 1000), signature } : null;
    });
  }

  /** Writes an approval down. Anybody may pay for this, because only the board can make the signature. */
  async approve(payer: Keypair, { project, from, to }: Step, signature: Uint8Array): Promise<Receipt> {
    try {
      return await this.sender.send(payer, this.call('approve',
        xdr.ScVal.scvU64(BigInt(project)), xdr.ScVal.scvBytes(bytes(from)), xdr.ScVal.scvBytes(bytes(to)), xdr.ScVal.scvBytes(signature)));
    } catch (error) {
      if (error instanceof Refused && /Error\(Crypto/.test(error.message)) {
        throw new Refused(null, "This is not the signature of the owner's board, or it is for another change.");
      }
      throw error;
    }
  }

  private call(fn: string, ...args: xdr.ScVal[]) {
    return Operation.invokeContractFunction({ contract: this.id, function: fn, args });
  }
}

const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
