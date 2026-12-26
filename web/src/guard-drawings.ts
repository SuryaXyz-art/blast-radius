import { el } from './dom.js';
import { s } from './stage.js';

/** A pull request on its way: a crate in front of a gate that only the button lifts. */
export function lane(label: string, branch: string): SVGElement {
  const stripes = [0, 1, 2, 3].map((i) => s('path', { d: `M136 ${41 + i * 15}l16 -11v9l-16 11z` }));
  const floor = Array.from({ length: 14 }, (_, i) => s('rect', { x: i * 20, y: 100 + (i % 2) * 4, width: 20, height: 4 }));
  return s('svg', { viewBox: '0 0 280 112', preserveAspectRatio: 'xMidYMax meet', 'aria-hidden': 'true' },
    s('text', { class: 'goal', x: 216, y: 80 }, branch.length > 7 ? 'main' : branch),
    s('path', { class: 'post', d: 'M130 100V10H158V100' }),
    s('g', { class: 'gate' }, s('rect', { x: 136, y: 30, width: 16, height: 68 }), ...stripes),
    s('g', { class: 'load' }, s('rect', { x: 14, y: 38, width: 100, height: 50 }), s('circle', { cx: 34, cy: 93, r: 7 }), s('circle', { cx: 94, cy: 93, r: 7 }),
      s('text', { x: 64, y: 75 }, label)),
    s('g', { class: 'floor' }, ...floor));
}

/**
 * A Dabao on a desk, seen from above. PROG is the button next to the USB plug.
 * With `press`, this drawing is the practice board and its button works. Without it, it only shows where to press.
 */
export function board(press: (() => void) | null, label: string): HTMLElement {
  const pads = [28, 92].flatMap((cy) => Array.from({ length: 12 }, (_, i) => s('circle', { cx: 76 + i * 15, cy, r: 3.4 })));
  return el('div', { class: 'board' },
    s('svg', { viewBox: '0 0 260 120', 'aria-hidden': 'true' },
      s('path', { class: 'cable', d: 'M0 60H36' }), s('rect', { class: 'plug', x: 32, y: 44, width: 30, height: 32, rx: 4 }),
      s('rect', { class: 'pcb', x: 56, y: 16, width: 198, height: 88, rx: 8 }), s('g', { class: 'pads' }, ...pads),
      s('rect', { class: 'other', x: 146, y: 51, width: 18, height: 18, rx: 3 }), s('rect', { class: 'chip', x: 180, y: 40, width: 40, height: 40, rx: 2 }),
      s('circle', { class: 'light', cx: 238, cy: 60, r: 5 })),
    press ? el('button', { type: 'button', id: 'prog', class: 'prog', 'aria-label': label, onclick: press }, 'PROG') : el('span', { class: 'prog', 'aria-hidden': 'true' }, 'PROG'));
}
