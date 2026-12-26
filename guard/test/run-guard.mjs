// Starts owner-button.mjs the way GitHub does it, and waits until it is done.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME, PROJECT } from './fake-github.mjs';

export const PROGRAM = fileURLToPath(new URL('../owner-button.mjs', import.meta.url));

export async function runGuard(github, { event, name, book, board, rpc, seconds = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-run-'));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(event));
  const child = spawn(process.execPath, [PROGRAM], {
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GITHUB_TOKEN: 'none', GITHUB_API_URL: github.address, GITHUB_REPOSITORY: NAME,
      GITHUB_REPOSITORY_ID: String(PROJECT), GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: join(dir, 'event.json'),
      BOOK: book, BOARD: board, WAIT_SECONDS: String(seconds), ...(rpc ? { STELLAR_RPC: rpc } : {}),
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { output += part; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  rmSync(dir, { recursive: true, force: true });
  return { code, output };
}
