import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const LENGTH = 360;

it('starts every part of the film where its label says', () => {
  const parts = [...read('index.html').matchAll(/data-at="(\d+)"><b>(\d+):(\d\d)<\/b>/g)].map(([, at, minutes, seconds]) => ({ at: Number(at), label: Number(minutes) * 60 + Number(seconds) }));
  expect(parts).toHaveLength(13);
  parts.forEach(({ at, label }, i) => {
    expect(at).toBe(label);
    expect(at).toBeLessThan(parts[i + 1]?.at ?? LENGTH);
  });
});

it('shows one subtitle after the other, and each one long enough to read', () => {
  const seconds = (time: string) => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  const lines = [...read('public/film/blast-radius.vtt').matchAll(/^(\S+) --> (\S+)\n((?:.+\n)+)/gm)].map(([, from, to, text]) => ({ from: seconds(from!), to: seconds(to!), text: text!.trim() }));
  expect(lines.length).toBeGreaterThan(100);
  lines.forEach(({ from, to, text }, i) => {
    expect(to).toBeLessThanOrEqual(lines[i + 1]?.from ?? LENGTH);
    expect(text.length / (to - from)).toBeLessThan(23);
  });
});
