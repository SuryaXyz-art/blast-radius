export type BlastErrorCode =
  | 'BAD_INPUT'
  | 'NOT_FOUND'
  | 'NOT_UPLOADED'
  | 'NOT_UPGRADEABLE'
  | 'SWAP_REFUSED'
  | 'NO_RUNNER'
  | 'NETWORK';

/** An expected problem, with a message a person can act on. */
export class BlastError extends Error {
  readonly code: BlastErrorCode;
  readonly hint: string | undefined;

  constructor(code: BlastErrorCode, message: string, hint?: string) {
    super(message);
    this.name = 'BlastError';
    this.code = code;
    this.hint = hint;
  }
}
