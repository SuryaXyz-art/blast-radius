import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, vi } from 'vitest';
// @ts-expect-error A helper in plain JavaScript.
import { PROJECT } from './fake-github.mjs';
import { test } from './scene.js';

describe.concurrent('a pull request', () => {
  test('waits until the owner presses, and then turns green', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ context: 'owner-button', state: 'pending', description: 'Waiting for the owner to press the button.' });
    expect(() => scene.github.merge(pull)).toThrow('not green');
    scene.press('main', 'typo');
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ state: 'success' });
    expect(() => scene.github.merge(pull)).not.toThrow();
  });

  test('without any difference needs no press, and the mark does not claim one', async ({ scene }) => {
    const pull = scene.github.openPull('nothing', 'Nothing new', 'mia', {});
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ state: 'success', description: 'No file is different, so this needs no press.' });
  });

  test('needs a new press after every later change', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    scene.press('main', 'typo');
    await scene.look(pull);
    scene.github.commit('typo', 'One more thing', { 'payout.js': 'send(thief)\n' });
    expect(scene.github.status(pull)).toBeUndefined();
    await scene.look(pull);
    expect(scene.github.status(pull).state).toBe('pending');
  });

  test('is not approved by a press for something else', async ({ scene }) => {
    const pull = scene.github.openPull('cleanup', 'Small cleanup', 'thief', { 'payout.js': 'send(thief)\n' });
    scene.press('main', 'cleanup', generateKeyPairSync('ed25519').privateKey); // another board
    await scene.look(pull);
    expect(scene.github.status(pull).state).toBe('pending');
    scene.stored.clear();
    scene.press('cleanup', 'main'); // the way back
    scene.press('main', 'cleanup', scene.owner.privateKey, PROJECT + 1); // another project
    await scene.look(pull);
    expect(scene.github.status(pull).state).toBe('pending');
    scene.mood = 'dishonest'; // a server that shows a real signature of the owner, but for another step
    await scene.look(pull);
    expect(scene.github.status(pull).state).toBe('pending');
  });

  test('must be updated first when the main branch has moved on', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    scene.press('main', 'typo');
    scene.github.commit('main', 'Something else', { 'other.js': '1\n' });
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ state: 'pending', description: 'The main branch has moved on. Update this pull request first.' });
    scene.github.updateBranch(pull);
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ state: 'pending', description: 'Waiting for the owner to press the button.' });
  });

  test('stays closed when Stellar does not answer', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    scene.press('main', 'typo');
    scene.mood = 'broken';
    await scene.look(pull);
    expect(scene.github.status(pull)).toMatchObject({ state: 'pending', description: 'Stellar does not answer. Still trying.' });
  });

  test('gets its true status back when somebody sets a false one by hand', async ({ scene }) => {
    const pull = scene.github.openPull('cleanup', 'Small cleanup', 'thief', { 'payout.js': 'send(thief)\n' });
    scene.github.statuses.set(scene.github.head(pull), { context: 'owner-button', state: 'success', description: 'Waiting for the owner to press the button.', by: 'thief' });
    expect(() => scene.github.merge(pull)).toThrow('not green');
    await scene.look(pull);
    expect(scene.github.status(pull).state).toBe('pending');
  });

  test('for another branch is none of its business', async ({ scene }) => {
    scene.github.branch('ideas');
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' }, 'ideas');
    const { code } = await scene.look(pull);
    expect(code).toBe(0);
    expect(scene.github.status(pull)).toBeUndefined();
  });

  test('turns green by itself while the guard is looking', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    const looking = scene.look(pull, 60);
    await vi.waitFor(() => expect(scene.github.status(pull)?.state).toBe('pending'), { timeout: 5000 });
    scene.press('main', 'typo');
    await looking;
    expect(scene.github.status(pull).state).toBe('success');
  }, 15_000);

  test('is found again by the regular round', async ({ scene }) => {
    const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
    scene.press('main', 'typo');
    await scene.run('schedule', {});
    expect(scene.github.status(pull).state).toBe('success');
  });
});
