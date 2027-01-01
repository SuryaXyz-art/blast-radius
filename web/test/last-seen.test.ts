import type { Project } from '@blast-radius/guard';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepSeen, lastSeen } from '../src/last-seen.js';

const step = { project: 7, from: 'a'.repeat(40), to: 'b'.repeat(40) };
const project: Project = {
  id: 7, name: 'Mia/shop', branch: 'main', url: 'https://github.com/Mia/shop', guard: null, enforced: true, more: false,
  waiting: [{ number: 2, title: 'Fix', author: 'mia', sha: 'c'.repeat(40), url: '', readUrl: '', behind: false, step, files: [] }],
  done: [{ sha: 'd'.repeat(40), title: 'Start', author: 'mia', at: new Date('2026-12-29T08:44:11Z'), url: '', step }],
};

describe('what the guard page saw last', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('comes back exactly as it was, so that a press still means the same change', () => {
    keepSeen(project);
    const seen = lastSeen('mia/SHOP')!;
    expect(seen.project).toEqual(project);
    expect(Date.now() - seen.at.getTime()).toBeLessThan(5000);
  });

  it('is never used for another project', () => {
    expect(lastSeen('Mia/shop')).toBeNull();
    keepSeen(project);
    expect(lastSeen('Mia/bank')).toBeNull();
  });

  it('is left out when it is damaged or when the browser does not store anything', () => {
    store.set('blast-radius-last-seen', '{"project":');
    expect(lastSeen('Mia/shop')).toBeNull();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    expect(() => keepSeen(project)).not.toThrow();
  });
});
