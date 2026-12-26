import type { TraceError } from './types.js';

/** Names of a contract's own errors, by contract address and number. */
export type ErrorNames = ReadonlyMap<string, ReadonlyMap<number, string>>;

const PLAIN: Record<string, string> = {
  'WasmVm MissingValue': 'the function it needs is gone',
  'WasmVm InvalidAction': 'the code crashed',
  'Storage MissingValue': 'a saved record is missing',
  'Storage ExceededLimit': 'it touches too much data for one transaction',
  'Value UnexpectedType': 'a value has the wrong type',
  'Value InvalidInput': 'a saved value can not be read',
  'Object UnexpectedSize': 'saved data has a different shape',
  'Auth InvalidAction': 'permission was refused',
  'Budget ExceededLimit': 'it needs more computing than the network allows',
};

const short = (id: string) => `${id.slice(0, 4)}…${id.slice(-4)}`;

/** One plain phrase for an error, with the exact code kept for developers. */
export function explain(error: TraceError | null, names?: ErrorNames): string {
  if (!error) return 'unknown error';
  const number = /^Contract #(\d+)$/.exec(error.code)?.[1];
  const known = number && error.contract ? names?.get(error.contract)?.get(Number(number)) : undefined;
  const plain = PLAIN[error.code];
  const what = known ? `${known} (${error.code})` : plain ? `${plain} (${error.code})` : error.code;
  return error.contract ? `${what} in ${short(error.contract)}` : what;
}
