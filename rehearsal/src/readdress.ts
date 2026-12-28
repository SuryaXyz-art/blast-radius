import { Address, xdr } from '@stellar/stellar-sdk';

/** Old address to new address. */
export type Moves = ReadonlyMap<string, string>;

/** Puts the new addresses into a value, however deep they are. */
export function readdress(value: xdr.ScVal, moves: Moves): xdr.ScVal {
  switch (value.type) {
    case 'scvAddress': {
      const now = moves.get(Address.fromScVal(value).toString());
      return now ? new Address(now).toScVal() : value;
    }
    case 'scvVec':
      return xdr.ScVal.scvVec((value.vec ?? []).map((item) => readdress(item, moves)));
    case 'scvMap': {
      const entries = (value.map ?? []).map(({ key, val }) => new xdr.ScMapEntry({ key: readdress(key, moves), val: readdress(val, moves) }));
      // Stellar refuses a map whose keys are not in order, and a new address may belong to another place.
      return xdr.ScVal.scvMap(entries.sort((a, b) => compare(a.key, b.key)));
    }
    default:
      return value;
  }
}

const bytesOf = (value: xdr.ScVal): Uint8Array => value.toXdr();

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

/** The first four bytes tell the type of a value, in the order of the network. */
const HEAD = 4;
/** After that, a text says how long it is. The network compares letters first, and lengths only at the end. */
const LENGTH = 4;
const SIGNED = new Set<xdr.ScVal['type']>(['scvI32', 'scvI64', 'scvI128', 'scvI256']);

/** The order that Stellar uses for the keys of a map. */
export function compare(a: xdr.ScVal, b: xdr.ScVal): number {
  if (a.type === 'scvVec' && b.type === 'scvVec') {
    const [x, y] = [a.vec ?? [], b.vec ?? []];
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const order = compare(x[i]!, y[i]!);
      if (order !== 0) return order;
    }
    return x.length - y.length;
  }
  const [x, y] = [bytesOf(a), bytesOf(b)];
  if (a.type !== b.type) return compareBytes(x.subarray(0, HEAD), y.subarray(0, HEAD));
  if (a.type === 'scvSymbol' || a.type === 'scvString' || a.type === 'scvBytes') return compareBytes(content(x), content(y));
  if (SIGNED.has(a.type) && (x[HEAD]! >> 7) !== (y[HEAD]! >> 7)) return (y[HEAD]! >> 7) - (x[HEAD]! >> 7);
  return compareBytes(x, y);
}

/** The letters of a text, without the zeros that fill up the last group of four. */
function content(x: Uint8Array): Uint8Array {
  const start = HEAD + LENGTH;
  const length = new DataView(x.buffer, x.byteOffset + HEAD, LENGTH).getUint32(0);
  return x.subarray(start, start + length);
}
