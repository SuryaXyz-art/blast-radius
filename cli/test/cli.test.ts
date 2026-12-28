import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [main, ...args], { encoding: 'utf8' });
const C = 'CALFCZ4TY2CLHDHNJWCZX6JKYGUPV7P3GNQ3UVABXNE5JCV2E774APUM';

describe('stellar-blast (needs npm run build)', () => {
  it('shows a recorded run again without the internet', () => {
    const { status, stdout } = run('--replay');
    expect(status).toBe(0);
    expect(stdout).toMatch(/\d+ of \d+ calls break\. \d+ other apps are affected\./);
    expect(stdout).toContain('HIDDEN BREAK');
    expect(stdout).toContain('This is not a finding against the project.');
    expect(stdout).not.toContain('\x1b[');
  });

  it.each([
    [['--help'], 0, 'crash-test a Stellar contract upgrade'],
    [[], 3, 'stellar-blast <contract>'],
    [[C], 3, 'Choose one of --code, --wasm or --sabotage'],
    [[C, '--code', 'ab', '--sabotage'], 3, 'Choose one of'],
    [[C, '--sabotage', '--network', 'moon'], 3, 'Unknown network "moon"'],
    [[C, '--sabotage', '--tests', 'missing.json'], 3, 'Could not read missing.json'],
    [[C, '--fast'], 3, 'See --help'],
    [['propose', C], 3, 'exactly one contract address'],
    [['propose', C, C, '--code', 'ab'], 3, 'save the report with --json'],
    [['propose', C, C, '--code', 'ab', '--json', 'report.json'], 3, 'PROPOSER_SECRET'],
    [['witness', C], 3, 'the test plan'],
    [['witness', C, '--plan', 'missing.json'], 3, 'WITNESS_SECRET'],
    [['witness', C, '--plan', 'missing.json', '--quick'], 3, 'A quick look is not enough'],
    [['propose', C, C, '--code', 'ab', '--json', 'report.json', '--quick'], 3, 'A quick look is not enough'],
    [[C, '--sabotage', '--plan', 'package.json'], 3, 'no test plan'],
    [['guard', 'demo/shop'], 3, 'address of the approval book'],
    [['guard', '--book', C], 3, 'the project'],
    [['guard', 'shop', '--book', C], 3, 'owner/name'],
  ])('%j exits with %i', (args, code, text) => {
    const { status, stdout, stderr } = run(...args);
    expect(stdout + stderr).toContain(text);
    expect(status).toBe(code);
    expect(stderr).not.toContain('    at ');
  });
});
