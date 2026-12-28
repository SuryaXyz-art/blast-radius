import type { Verdict } from '@blast-radius/engine';
import { VERDICT } from './words.js';

const NS = 'http://www.w3.org/2000/svg';
const FLOOR = 372;
const VAULT = { x: 470, w: 170 };

export function s(tag: string, attributes: Record<string, string | number> = {}, ...children: (Node | string)[]): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

/** The black and yellow mark that cameras follow in a real crash test. */
const marker = (x: number, y: number, r: number) => s('g', { transform: `translate(${x} ${y}) scale(${r / 11})`, class: 'marker' },
  s('circle', { r: 11 }), s('path', { d: 'M0 0V-11A11 11 0 0 1 11 0ZM0 0V11A11 11 0 0 1-11 0Z' }));

function dummy(x: number, label: string): SVGElement {
  const mouth = s('path', { class: 'mouth', d: 'M-9 -106Q0 -99 9 -106' });
  return s('g', { class: 'app', transform: `translate(${x} ${FLOOR})`, 'data-state': 'idle' },
    s('g', { class: 'body' },
      s('path', { class: 'seat', d: 'M-34 0V-10H34V0Z' }),
      s('path', { class: 'torso', d: 'M-24 -10L-20 -74Q0 -86 20 -74L24 -10Z' }),
      s('path', { class: 'crack', d: 'M4 -80L-6 -62L7 -50L-7 -34L5 -20L-1 -10' }),
      s('path', { class: 'arm', d: 'M-19 -66Q-40 -48 -34 -24M19 -66Q40 -48 34 -24' }),
      s('circle', { class: 'head', cy: -114, r: 27 }),
      s('path', { class: 'eyes', d: 'M-9 -119V-115M9 -119V-115' }),
      s('path', { class: 'eyes-hit', d: 'M-13 -122L-5 -114M-5 -122L-13 -114M5 -122L13 -114M13 -122L5 -114' }),
      mouth,
      marker(0, -46, 11)),
    s('g', { class: 'says' }, s('path', { d: 'M22 -166H70V-140H40L28 -130L31 -140H22Z' }), s('text', { x: 46, y: -147 }, '"OK"')),
    s('text', { class: 'name', y: 42 }, label),
    s('text', { class: 'state', y: 66 }, ''));
}

/** Draws the crash test: a sled with the new code, the vault, and every app that depends on it. */
export class Stage {
  private readonly apps = new Map<string, { node: SVGElement; cable: SVGElement; label: string }>();
  private readonly crowd = s('g');
  private readonly cables = s('g', { class: 'cables' });
  private readonly sled: SVGElement;
  private readonly vault: SVGElement;
  private readonly wave = s('g', { class: 'wave' });
  private readonly title: Element;

  constructor(private readonly svg: SVGSVGElement) {
    this.title = svg.querySelector('title')!;
    const wall = s('g', { class: 'wall' });
    for (let x = 0; x <= 1200; x += 40) wall.append(s('path', { d: `M${x} 0V${FLOOR}`, class: x % 200 === 0 ? 'major' : '' }));
    for (let y = FLOOR; y >= 0; y -= 40) wall.append(s('path', { d: `M0 ${y}H1200`, class: '' }));
    const ruler = s('g', { class: 'ruler' }, s('rect', { x: 0, y: FLOOR, width: 1200, height: 12 }));
    for (let x = 0; x < 1200; x += 40) ruler.append(s('rect', { class: 'tick', x, y: FLOOR + (x % 80 === 0 ? 0 : 6), width: 40, height: 6 }));

    for (const r of [120, 260, 420, 600]) this.wave.append(s('circle', { cx: VAULT.x + VAULT.w / 2, cy: FLOOR - 80, r }));
    this.vault = s('g', { class: 'vault', 'data-state': 'idle' },
      s('rect', { x: VAULT.x, y: FLOOR - 176, width: VAULT.w, height: 170, rx: 6 }),
      s('rect', { class: 'door', x: VAULT.x + 16, y: FLOOR - 160, width: VAULT.w - 32, height: 138, rx: 4 }),
      s('path', { class: 'feet', d: `M${VAULT.x + 14} ${FLOOR - 6}v6h26v-6M${VAULT.x + VAULT.w - 40} ${FLOOR - 6}v6h26v-6` }),
      s('path', { class: 'crack', d: `M${VAULT.x} ${FLOOR - 120}l34 14l-12 22l40 10l-16 26l30 12` }),
      s('g', { class: 'wheel' }, s('path', { d: `M${VAULT.x + 85} ${FLOOR - 134}v84M${VAULT.x + 43} ${FLOOR - 92}h84` })),
      marker(VAULT.x + 85, FLOOR - 92, 24),
      s('text', { class: 'name', x: VAULT.x + 85, y: FLOOR + 42 }, 'Vault'));
    this.sled = s('g', { class: 'sled', 'data-at': 'start' },
      s('path', { class: 'rail', d: `M0 ${FLOOR - 8}H212` }),
      s('circle', { cx: 40, cy: FLOOR - 8, r: 8 }), s('circle', { cx: 170, cy: FLOOR - 8, r: 8 }),
      s('rect', { class: 'box', x: 14, y: FLOOR - 112, width: 180, height: 92 }),
      s('path', { class: 'bumper', d: `M212 ${FLOOR - 116}V${FLOOR - 4}` }),
      s('text', { class: 'load', x: 104, y: FLOOR - 58 }, 'New code'));
    svg.append(wall, this.wave, this.cables, ruler, this.sled, this.vault, this.crowd);
  }

  /** Places the apps. New ones can join while the test is still running. */
  setApps(apps: { id: string; label: string }[], vaultLabel = 'Vault'): void {
    this.apps.clear();
    this.vault.querySelector('.name')!.textContent = vaultLabel;
    this.vault.classList.toggle('long', vaultLabel.length > 8);
    for (const app of apps) this.apps.set(app.id, { node: dummy(0, app.label), cable: s('path'), label: app.label });
    this.place();
  }

  addApp(id: string, label: string): void {
    if (this.apps.has(id) || this.apps.size >= 7) return;
    this.apps.set(id, { node: dummy(0, label), cable: s('path'), label });
    this.place();
  }

  private place(): void {
    const from = VAULT.x + VAULT.w;
    const width = (1200 - from) / Math.max(3, this.apps.size);
    const scale = Math.min(1, width / 150);
    this.crowd.replaceChildren();
    this.cables.replaceChildren();
    [...this.apps.values()].forEach(({ node, cable }, i) => {
      const x = from + width * (i + 0.5);
      node.setAttribute('transform', `translate(${x} ${FLOOR})`);
      node.style.setProperty('--size', String(scale));
      node.classList.toggle('small', scale < 1);
      this.crowd.append(node);
      cable.setAttribute('d', `M${from} ${FLOOR - 140}Q${(from + x) / 2} ${FLOOR - 280 - i * 8} ${x} ${FLOOR - 142 * scale}`);
      this.cables.append(cable);
    });
  }

  reset(): void {
    this.svg.dataset['phase'] = 'idle';
    this.sled.dataset['at'] = 'start';
    this.vault.dataset['state'] = 'idle';
    for (const id of this.apps.keys()) this.setState(id, null);
    this.title.textContent = 'A vault with the apps that depend on it';
  }

  approach(): void {
    this.svg.dataset['phase'] = 'running';
    this.sled.dataset['at'] = 'near';
  }

  setState(id: string, verdict: Verdict | null): void {
    const app = this.apps.get(id);
    if (!app) return;
    app.node.dataset['state'] = app.cable.dataset['state'] = verdict ?? 'idle';
    app.node.querySelector('.state')!.replaceChildren(...(verdict
      ? [VERDICT[verdict].sign, s('tspan', { class: 'word' }, ` ${VERDICT[verdict].word}`)] : []));
  }

  /** The new code goes in. What it does to the vault comes later. */
  hit(): void {
    this.sled.dataset['at'] = 'hit';
  }

  /** The result. The rings only spread when something really breaks. */
  finish(broken: boolean): void {
    this.hit();
    this.svg.dataset['phase'] = broken ? 'broken' : 'held';
    this.vault.dataset['state'] = broken ? 'breaks' : 'holds';
    const states = [...this.apps.values()].map((a) => `${a.label}: ${a.node.querySelector('.state')!.textContent || 'not tested'}`);
    this.title.textContent = `The new code hits the vault. ${states.join('. ')}.`;
  }
}
