import type { Desk } from './desk.js';
import { el, explain } from './dom.js';
import { Room } from './room.js';
import { canUseBoard } from './serial-board.js';

const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const canNotify = canUseBoard && 'Notification' in globalThis;
const TITLE = document.title;
/** What waits for a press in each room. The title of the tab shows the sum. */
const waiting = new Map<LiveRoom, number>();

/** A room for something real. It keeps itself up to date, and tells the person what happened while another window was in front. */
export abstract class LiveRoom extends Room {
  private line: HTMLElement | null = null;
  private lastLook = 0;
  private nextLook: ReturnType<typeof setTimeout> | undefined;
  private looks = 0;
  /** Why the last look did not work. */
  protected missed = '';

  constructor(root: HTMLElement, desk: Desk) {
    super(root, desk);
    // Somebody who comes back from another window wants to see at once what they did there.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.nextLook && Date.now() - this.lastLook > 15_000) void this.lookAgain(true);
    });
  }

  /** How long to wait before the next look. */
  protected abstract get pause(): number;
  /** How many things wait for a press now. */
  protected abstract get open(): number;
  /** Looks again, without a word to the person. True when there is something new to show. */
  protected abstract look(thorough: boolean): Promise<boolean>;

  /** Every look plans the next one. */
  protected plan(): void {
    this.lastLook = Date.now();
    clearTimeout(this.nextLook);
    this.nextLook = setTimeout(() => void this.lookAgain(this.looks++ % 4 === 0), this.pause);
  }

  private async lookAgain(thorough: boolean): Promise<void> {
    let news = false;
    try {
      if (!this.busy) news = await this.look(thorough);
      if (news) this.desk.save(); // what was seen first must still count after a reload
      this.missed = '';
    } catch (error) {
      this.missed = explain(error);
    }
    this.plan();
    if (this.busy) return;
    if (news) this.draw();
    else this.line?.replaceWith(this.drawLive()); // everything else stays as it is, because somebody may be reading it
  }

  protected notify(title: string, body: string): void {
    if (!canNotify || Notification.permission !== 'granted') return;
    new Notification(title, { body, tag: title }).onclick = () => window.focus();
  }

  protected override draw(): void {
    super.draw();
    waiting.set(this, this.open);
    const sum = [...waiting.values()].reduce((a, b) => a + b, 0);
    document.title = sum > 0 ? `(${sum}) ${TITLE}` : TITLE;
  }

  protected drawLive(): HTMLElement {
    const state = canNotify ? Notification.permission : 'denied';
    const listen = () => void Notification.requestPermission().then(() => this.draw());
    return this.line = el('p', { class: 'row live', 'data-ok': this.missed === '' }, el('span', { class: 'lamp', 'aria-hidden': 'true' }),
      el('span', {}, this.missed ? `The last look did not work. ${this.missed}` : `This page keeps itself up to date. Last look: ${CLOCK.format(this.lastLook)}.`),
      state === 'default' ? this.button(`${this.root.id}-listen`, 'Tell me when something happens', listen) : null,
      state === 'granted' ? el('span', {}, 'You get a message when something happens. Keep this tab open.') : null);
  }
}
