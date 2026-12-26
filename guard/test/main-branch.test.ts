import { describe, expect, vi } from 'vitest';
import { test } from './scene.js';

describe.concurrent('the main branch', () => {
  test('shows a red mark when something got in without a press', async ({ scene }) => {
    const before = scene.github.sha('main');
    const after = scene.github.commit('main', 'Hotfix', { 'payout.js': 'send(thief)\n' });
    const { code } = await scene.run('push', { before, after });
    expect(code).toBe(1);
    expect(scene.github.statuses.get(after)).toMatchObject({ state: 'failure', description: 'This change got in without a press on the button.' });
  });

  test('turns green when the owner approves it a little later, like the first commit of the guard itself', async ({ scene }) => {
    const before = scene.github.sha('main');
    const after = scene.github.commit('main', 'Add the guard', { '.github/workflows/owner-button.yml': 'name: Guard\n' });
    const looking = scene.run('push', { before, after }, 60);
    await vi.waitFor(() => expect(scene.github.statuses.get(after)?.state).toBe('failure'), { timeout: 5000 });
    scene.press(before, after);
    expect((await looking).code).toBe(0);
    expect(scene.github.statuses.get(after).state).toBe('success');
  }, 15_000);

  test('shows a red mark when somebody goes back to an old version', async ({ scene }) => {
    const old = scene.github.sha('main');
    scene.github.openPull('fix', 'Close a hole', 'mia', { 'payout.js': 'check(); send(customer)\n' });
    scene.press('main', 'fix');
    await scene.look(1);
    const { after: safe } = scene.github.merge(1);
    scene.github.goBack(old);
    expect(scene.github.tree('main')).toBe(scene.github.tree(old));
    expect((await scene.run('push', { before: safe, after: scene.github.sha('main') })).code).toBe(1);
  });

  for (const method of ['merge', 'squash']) {
    test(`is content with an approved pull request (${method})`, async ({ scene }) => {
      const pull = scene.github.openPull('typo', 'Fix a typo', 'mia', { 'README.md': 'A small shop\n' });
      scene.github.commit('typo', 'And another one', { 'README.md': 'A very small shop\n' });
      scene.press('main', 'typo');
      await scene.look(pull);
      const { before, after } = scene.github.merge(pull, method);
      expect((await scene.run('push', { before, after })).code).toBe(0);
      expect(scene.github.statuses.get(after).state).toBe('success');
    });
  }
});
