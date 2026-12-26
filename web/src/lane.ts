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
