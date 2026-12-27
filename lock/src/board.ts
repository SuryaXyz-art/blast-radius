import { Keypair } from '@stellar/stellar-sdk';

/** Anything that can approve with an Ed25519 key: the Dabao on a desk, or a stand-in for trying things out. */
export interface Board {
  readonly name: string;
  publicKey(): Promise<Uint8Array>;
  /** Resolves when a person has approved these exact 32 bytes. */
  sign(digest: Uint8Array): Promise<Uint8Array>;
}

/** A stand-in without hardware. Its key lives in this program, so it proves the flow, not the safety. */
export class SoftwareBoard implements Board {
  readonly name = 'Practice board (software)';

  constructor(private readonly key: Keypair = Keypair.random()) {}

  publicKey() {
    return Promise.resolve(Uint8Array.from(this.key.rawPublicKey()));
  }

  /** To carry on after a reload of the page. */
  secret() {
    return this.key.secret();
  }

  sign(digest: Uint8Array) {
    return Promise.resolve(Uint8Array.from(this.key.sign(digest)));
  }
}

/** The text protocol of the board's firmware, without the cable. See firmware/README.md. */
export const protocol = {
  askKey: 'br-key',
  askApproval: (digestHex: string) => `br-approve ${digestHex}`,
  askAgain: (digestHex: string) => `br-result ${digestHex}`,
  /** Reads one line from the board. Lines that are not for us give null. */
  read(line: string): { kind: 'key' | 'signature'; value: string } | { kind: 'touch' | 'stopped' } | { kind: 'error'; reason: string } | null {
    const [mark, word, value = ''] = line.trim().split('|');
    if (mark !== 'BR') return null;
    if (word === 'KEY' && /^[0-9a-f]{64}$/.test(value)) return { kind: 'key', value };
    if (word === 'SIG' && /^[0-9a-f]{128}$/.test(value)) return { kind: 'signature', value };
    if (word === 'TOUCH') return { kind: 'touch' };
    if (word === 'STOPPED') return { kind: 'stopped' };
    if (word === 'ERR') return { kind: 'error', reason: value };
    return null;
  },
};
