import { readFileSync } from 'node:fs';
import { Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { TESTNET } from '@blast-radius/engine';
import { hex } from '@blast-radius/lock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Book, GitHub, GUARD_PATH, isEnforced, markHistory, projectName, readGuardFile, RULE, stepDigest, TooManyQuestions, TRIGGERS, warnings, workflowFile, type Commit, type FileChange } from '../src/index.js';
// @ts-expect-error A helper in plain JavaScript.
import { fakeGitHub, NAME, PROJECT, treeHash } from './fake-github.mjs';

const BOOK = 'CDGWE3TV5IEMPTGBMHVXC5IFU5PQRASMEDBQCFCZVLZUMC2PM3DA5LWZ';
const BOARD = 'ab'.repeat(32);
const SCRIPT = readFileSync(new URL('../owner-button.mjs', import.meta.url), 'utf8');

describe('the stand-in for GitHub', () => {
  it('calculates the same fingerprints as Git', () => {
    expect(treeHash({})).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    // git write-tree, with these files
    expect(treeHash({ 'README.md': 'A shop\n', 'src/shop.js': 'send(customer)\n', 'src.txt': 'x\n', 'src/deep/er/file.js': '' })).toBe('8776aed364d8f4273f422af3b6381c759b5bbaf6');
  });
});

describe('stepDigest', () => {
  it('gives the bytes that the contract checks', () => {
    // This is what a real book on testnet answered to digest(515646831, 11…11, 22…22).
    const digest = stepDigest('Test SDF Network ; September 2015', 'CDWENDBH76M46BSCQ2UDLUSNCX23HXBP5KGJBS6B53W7HPUCY6KEWHSB', { project: 515646831, from: '11'.repeat(20), to: '22'.repeat(20) });
    expect(hex(digest)).toBe('57149896a68471ba23a6cc1e3e68ece55507b86c6485b85f9a20c06cf4b54ee2');
  });
});

it('looks up the same step twice, because people take a change back and bring it in again', async () => {
  const board = Keypair.random();
  const [step, other] = [{ project: PROJECT, from: '11'.repeat(20), to: '22'.repeat(20) }, { project: PROJECT, from: '22'.repeat(20), to: '11'.repeat(20) }];
  const getLedgerEntries = vi.fn(async (...keys: xdr.LedgerKey[]) => ({
    entries: [{ key: keys[0]!, val: { type: 'contractData', contractData: { val: nativeToScVal({ at: 1_798_000_000n, signature: board.sign(book.digest(step) as never) }) } } }],
  }));
  const book = new Book({ network: TESTNET, ask: async () => xdr.ScVal.scvBytes(board.rawPublicKey()), api: { getLedgerEntries } } as never, BOOK);
  expect((await book.approvals([step, other, step])).map((approval) => approval?.at.getTime() ?? null)).toEqual([1_798_000_000_000, null, 1_798_000_000_000]);
  expect(getLedgerEntries.mock.calls[0]).toHaveLength(2); // Stellar refuses a question that names an entry twice
});

describe('the guard file', () => {
  const file = workflowFile(SCRIPT, { book: BOOK, board: BOARD, branch: 'main' });

  it('carries the whole program, unchanged', () => {
    const inside = file.split("<<'PROGRAM'\n")[1]!.split('\n          PROGRAM\n')[0]!;
    expect(inside.split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n')).toBe(SCRIPT.replaceAll('\r\n', '\n').trimEnd());
  });

  it('starts only on what the owner is told to allow on GitHub', () => {
    const on = file.split('\non:\n')[1]!.split('\npermissions:')[0]!;
    expect(on.match(/^ {2}\w+(?=:)/gm)!.map((name) => name.trim())).toEqual(TRIGGERS);
  });

  it('can be read back', () => {
    expect(readGuardFile(file)).toMatchObject({ book: BOOK, board: BOARD });
    expect(readGuardFile('name: Something else\n')).toBeNull();
  });

  it('never mixes text from a pull request into the program', () => {
    expect(SCRIPT).not.toContain('${{');
    const program = file.slice(file.indexOf('steps:'));
    expect(program).not.toContain('${{');
    expect(file).not.toMatch(/^[\s-]*uses:/m); // no outside code, not even a checkout
  });
});

describe('the rule for GitHub', () => {
  const active = RULE.rules.map(({ type, parameters }) => ({ type, ...(parameters ? { parameters } : {}) })) as Parameters<typeof isEnforced>[0];

  it('counts as switched on', () => { expect(isEnforced(active)).toBe(true); });
  it('does not count without the button', () => { expect(isEnforced(active.filter(({ type }) => type !== 'required_status_checks'))).toBe(false); });
  it('does not count when changes need no pull request', () => { expect(isEnforced(active.filter(({ type }) => type !== 'pull_request'))).toBe(false); });
  it('does not count when anybody can set the mark', () => {
    const open = [active.find(({ type }) => type === 'pull_request')!, { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'owner-button' }] } }];
    expect(isEnforced(open)).toBe(false);
  });
});

describe('projectName', () => {
  for (const input of ['demo/shop', ' https://github.com/demo/shop ', 'github.com/demo/shop.git', 'https://github.com/demo/shop/pull/3?a=1#top', 'https://www.github.com/demo/shop/']) {
    it(`understands "${input.trim()}"`, () => { expect(projectName(input)).toBe('demo/shop'); });
  }
  for (const input of ['', 'shop', 'https://example.com/demo/shop', 'https://github.com/demo', 'demo shop/x']) {
    it(`says no to "${input}"`, () => { expect(() => projectName(input)).toThrow('owner/name'); });
  }
});

describe('warnings', () => {
  const file = (path: string, more: Partial<FileChange> = {}): FileChange => ({ path, oldPath: null, added: 1, removed: 0, unreadable: false, ...more });

  it('says nothing about a normal change', () => { expect(warnings([file('src/shop.js'), file('README.md')])).toEqual([]); });
  it('points at the guard, at other workflows, at outside code and at unreadable files', () => {
    expect(warnings([file(GUARD_PATH)])).toEqual(['It changes the guard itself.']);
    expect(warnings([file('old.yml', { oldPath: GUARD_PATH })])).toEqual(['It changes the guard itself.']);
    expect(warnings([file('.github/workflows/release.yml')])).toEqual(["It changes what GitHub's computers do."]);
    expect(warnings([file('web/package-lock.json')])).toEqual(['It changes which outside code the project uses.']);
    expect(warnings([file('web/.gitattributes')])).toEqual(['It changes which files GitHub hides from readers.']);
    expect(warnings([file('logo.png', { unreadable: true })])).toEqual(["It has files that GitHub can't show as text."]);
  });
});

describe('markHistory', () => {
  const commits = ['e', 'd', 'c', 'b'].map((to, i, all) => ({ step: { project: 1, from: all[i + 1] ?? 'a', to } })) as Commit[];
  const pressedFor = (...letters: string[]) => ({ to }: { to: string }) => letters.includes(to);

  it('shows what got in without a press since the first press', () => { expect(markHistory(commits, pressedFor('e', 'c'))).toEqual(['pressed', 'missing', 'pressed', 'unclear']); });
  it('does not blame a project that has just started', () => { expect(markHistory(commits, pressedFor())).toEqual(['unclear', 'unclear', 'unclear', 'unclear']); });
  it('is not fooled when all presses were pushed out of sight', () => { expect(markHistory(commits, pressedFor(), true)).toEqual(['missing', 'missing', 'missing', 'missing']); });
  it('does not take a commit without changes for a press', () => {
    const list = [{ step: { project: 1, from: 'b', to: 'b' } }, { step: { project: 1, from: 'a', to: 'b' } }, { step: { project: 1, from: 'a', to: 'a' } }] as Commit[];
    expect(markHistory(list, pressedFor())).toEqual(['same', 'unclear', 'same']);
  });
});

describe('GitHub', () => {
  let github: any;
  beforeEach(async () => { github = await fakeGitHub(); });
  afterEach(() => { github.close(); vi.unstubAllGlobals(); });
  const read = () => new GitHub(github.address, `${github.address}/raw`).project(NAME);

  it('reads what waits and what is in already', async () => {
    const start = github.commit('main', 'Start', { 'README.md': 'A shop\n' });
    github.commit('main', 'Add the guard', { [GUARD_PATH]: workflowFile(SCRIPT, { book: BOOK, board: BOARD, branch: 'main' }) });
    github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    github.commit('typo', 'More', { 'more.js': '1\n2\n' });
    const project = await read();
    expect(project).toMatchObject({ id: PROJECT, name: NAME, branch: 'main', enforced: true, guard: { book: BOOK, board: BOARD } });
    expect(project.waiting).toMatchObject([{
      number: 1, title: 'Fix a typo', author: 'mia', behind: false, readUrl: `https://github.com/${NAME}/compare/${github.sha('main')}...${github.sha('typo')}`,
      step: { project: PROJECT, from: github.tree('main'), to: github.tree('typo') },
      files: [{ path: 'README.md', added: 1, removed: 1 }, { path: 'more.js', added: 2, removed: 0 }],
    }]);
    expect(project.done.map(({ title }) => title)).toEqual(['Add the guard', 'Start', 'Nothing yet']);
    expect(project.done[0]!.step).toEqual({ project: PROJECT, from: github.tree(start), to: github.tree('main') });
    expect(project.done[2]!.step.from).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
  });

  it('says when more pull requests are waiting than it shows', async () => {
    for (let i = 1; i <= 6; i++) github.openPull(`change-${i}`, `Change ${i}`, 'mia', { [`${i}.js`]: '1\n' });
    expect(await read()).toMatchObject({ more: false, waiting: { length: 6 } });
    github.openPull('change-7', 'Change 7', 'mia', { '7.js': '1\n' });
    const { more, waiting } = await read();
    expect(more).toBe(true);
    expect(waiting.map(({ number }) => number)).toEqual([7, 6, 5, 4, 3, 2]);
  });

  it('notices that somebody switched the rule off', async () => {
    github.commit('main', 'Add the guard', { [GUARD_PATH]: workflowFile(SCRIPT, { book: BOOK, board: BOARD, branch: 'main' }) });
    github.rules.length = 0;
    expect((await read()).enforced).toBe(false);
  });

  describe('looks again', () => {
    const start = async () => {
      github.commit('main', 'Add the guard', { [GUARD_PATH]: workflowFile(SCRIPT, { book: BOOK, board: BOARD, branch: 'main' }) });
      github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
      const reader = new GitHub(github.address, `${github.address}/raw`);
      return { reader, project: await reader.project(NAME) };
    };

    it('gives back the same project when nothing is new, for one question', async () => {
      const { reader, project } = await start();
      const ask = vi.spyOn(globalThis, 'fetch');
      expect(await reader.refresh(project, false)).toBe(project);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(await reader.refresh(project, true)).toBe(project);
      expect(ask).toHaveBeenCalledTimes(4);
      ask.mockRestore();
    });

    it('notices a new pull request, a new commit in one, and one that is gone', async () => {
      const { reader, project } = await start();
      github.openPull('tidy', 'Tidy up', 'leo', { 'tidy.js': '1\n' });
      const second = await reader.refresh(project, false);
      expect(second.waiting.map(({ number }) => number)).toEqual([2, 1]);
      github.commit('typo', 'More', { 'more.js': '1\n' });
      const third = await reader.refresh(second, false);
      expect(third.waiting[1]!.step).not.toEqual(second.waiting[1]!.step);
      github.statuses.set(github.head(2), { context: 'owner-button', state: 'success', by: 'github-actions' });
      github.merge(2);
      expect((await reader.refresh(third, false)).waiting.map(({ number }) => number)).toEqual([1]);
    });

    it('notices a change without a pull request, and a rule that was switched off', async () => {
      const { reader, project } = await start();
      github.commit('main', 'Hotfix', { 'payout.js': 'send(thief)\n' }, 'stolen-account');
      expect(await reader.refresh(project, false)).toBe(project);
      const after = await reader.refresh(project, true);
      expect(after.done[0]).toMatchObject({ title: 'Hotfix', author: 'stolen-account' });
      github.rules.length = 0;
      expect((await reader.refresh(after, true)).enforced).toBe(false);
    });

    it('makes the questions of the hour last', async () => {
      const { reader } = await start();
      const minutes = async (left: number) => {
        const headers = { 'x-ratelimit-remaining': String(left), 'x-ratelimit-reset': String(Math.round(Date.now() / 1000) + 1800) };
        vi.stubGlobal('fetch', async () => new Response('{}', { status: 500, headers }));
        await reader.project(NAME).catch(() => {});
        return Math.round(reader.pause / 60_000);
      };
      expect(reader.pause).toBe(60_000);
      expect([await minutes(4000), await minutes(55), await minutes(25), await minutes(10)]).toEqual([1, 1, 3, 30]);
    });
  });

  it('shows a merged pull request as one change', async () => {
    github.commit('main', 'Start', { 'README.md': 'A shop\n' });
    github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    github.commit('typo', 'More', { 'more.js': '1\n' });
    github.statuses.set(github.head(1), { context: 'owner-button', state: 'success', by: 'github-actions' });
    github.merge(1);
    expect((await read()).done.map(({ title }) => title)).toEqual(['Merge pull request #1', 'Start', 'Nothing yet']);
  });

  it('says what went wrong in plain words', async () => {
    const answer = (status: number, headers = {}) => vi.stubGlobal('fetch', async () => new Response('{}', { status, headers }));
    answer(404);
    await expect(read()).rejects.toThrow("no public project with this name");
    answer(409);
    await expect(read()).rejects.toThrow('still empty');
    answer(403, { 'x-ratelimit-reset': '1800000000' });
    await expect(read()).rejects.toThrow('60 questions per hour');
    await expect(read()).rejects.toBeInstanceOf(TooManyQuestions);
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    await expect(read()).rejects.toThrow('Check your internet');
  });
});
