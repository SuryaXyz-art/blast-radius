import type { Step } from './book.js';
import type { Commit } from './github.js';

/** "same": no file changed. "unclear": there was no press, but the change may be older than the guard. */
export type Mark = 'pressed' | 'same' | 'missing' | 'unclear';

/**
 * Marks every change in the main branch, newest first.
 * `started` is true when a press was seen for this project before. Then a list without any press is a bad sign,
 * because somebody may have pushed the approved changes out of sight.
 */
export function markHistory(done: Commit[], approved: (step: Step) => boolean, started = false): Mark[] {
  const first = done.findLastIndex(({ step }) => approved(step));
  return done.map(({ step }, i) => {
    if (approved(step)) return 'pressed';
    if (step.from === step.to) return 'same';
    return i < first || (first === -1 && started) ? 'missing' : 'unclear';
  });
}
