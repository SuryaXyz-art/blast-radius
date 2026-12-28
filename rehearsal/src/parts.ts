import { Refused } from '@blast-radius/lock';

/**
 * Sends a long list in several transactions, one after the other. `share` is how much of a transaction one item needs.
 * When the network says that a part is too big, nothing was sent, and it goes again in two halves.
 */
export async function inParts<T>(list: T[], share: (item: T) => number, send: (part: T[]) => Promise<string>): Promise<string[]> {
  const parts: T[][] = [];
  let used = 1;
  for (const item of list) {
    if (used + share(item) > 1) {
      parts.push([]);
      used = 0;
    }
    parts.at(-1)!.push(item);
    used += share(item);
  }
  const txs: string[] = [];
  while (parts.length > 0) {
    const part = parts.shift()!;
    try {
      txs.push(await send(part));
    } catch (error) {
      if (!(error instanceof Refused) || part.length === 1) throw error;
      parts.unshift(part.slice(0, part.length >> 1), part.slice(part.length >> 1));
    }
  }
  return txs;
}
