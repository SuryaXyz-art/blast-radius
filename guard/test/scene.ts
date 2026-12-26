import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TESTNET } from '@blast-radius/engine';
import { test as plain } from 'vitest';
import { stepDigest } from '../src/book.js';
// @ts-expect-error A helper in plain JavaScript, shared with scripts/guard-check.mjs.
import { fakeGitHub, PROJECT } from './fake-github.mjs';
// @ts-expect-error See above.
import { runGuard } from './run-guard.mjs';

const BOOK = 'CDGWE3TV5IEMPTGBMHVXC5IFU5PQRASMEDBQCFCZVLZUMC2PM3DA5LWZ';

/** A project on a stand-in for GitHub, an owner with a button, and a stand-in for Stellar. */
export class Scene {
  readonly owner = generateKeyPairSync('ed25519');
  /** What the stand-in for Stellar has stored: signed bytes to signature. */
  readonly stored = new Map<string, Buffer>();
  mood: 'honest' | 'broken' | 'dishonest' = 'honest';

  private constructor(readonly github: any, private readonly stellar: Server) {}

  static async open(): Promise<Scene> {
    let scene: Scene;
    const stellar = createServer(async (request, response) => {
      let body = '';
      for await (const part of request) body += part;
      if (scene.mood === 'broken') return void response.writeHead(503).end();
      const place = Buffer.from(JSON.parse(body).params.keys[0], 'base64');
      // The signed bytes are the last 32 before the four bytes for "kept for good".
      const signature = scene.mood === 'dishonest' ? [...scene.stored.values()][0] : scene.stored.get(place.subarray(-36, -4).toString('hex'));
      response.end(JSON.stringify({ result: { entries: signature ? [{ xdr: Buffer.concat([Buffer.alloc(80), signature]).toString('base64') }] : [] } }));
    });
    await new Promise<void>((resolve) => stellar.listen(0, '127.0.0.1', resolve));
    scene = new Scene(await fakeGitHub(), stellar);
    scene.github.commit('main', 'Start', { 'README.md': 'A shop\n', 'payout.js': 'send(customer)\n' });
    return scene;
  }

  press(from: string, to: string, key: KeyObject = this.owner.privateKey, project: number = PROJECT) {
    const digest = stepDigest(TESTNET.passphrase, BOOK, { project, from: this.github.tree(from), to: this.github.tree(to) });
    this.stored.set(Buffer.from(digest).toString('hex'), sign(null, digest, key));
  }

  /** Runs the guard once. With `seconds`, it keeps looking for that long. */
  run(name: string, event: object, seconds = 0): Promise<{ code: number; output: string }> {
    const board = (this.owner.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32).toString('hex');
    return runGuard(this.github, { name, event, book: BOOK, board, rpc: `http://127.0.0.1:${(this.stellar.address() as AddressInfo).port}`, seconds });
  }

  look(number: number, seconds = 0) {
    return this.run('pull_request_target', { pull_request: { number } }, seconds);
  }

  close() {
    this.github.close();
    this.stellar.close();
  }
}

/** Every test gets its own scene, so they can all run at the same time. */
export const test = plain.extend<{ scene: Scene }>({
  scene: async ({}, use) => {
    const scene = await Scene.open();
    await use(scene);
    scene.close();
  },
});
