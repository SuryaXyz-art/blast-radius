import type { Desk, DeskUser, Link } from './desk.js';
import { el } from './dom.js';

const WORDS: Partial<Record<Link, string>> = { ready: 'Your Dabao is connected', away: 'Your Dabao is unplugged' };

/** A sign in the corner that always shows how the real board is doing, and what a press would approve. Visitors without a board never see it. */
export class BoardSign implements DeskUser {
  private note: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly root: HTMLElement, private readonly desk: Desk) {
    desk.join(this);
    this.draw();
  }

  boardChanged(): void {
    this.draw();
  }

  /** Joins last, so this is only for a press that no other part of the page could use. */
  boardPressed(): boolean {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.say(null), 9000);
    this.say('I felt that press. Nothing was waiting for it, so nothing was signed.');
    return true;
  }

  private say(note: string | null): void {
    this.note = note;
    this.draw();
  }

  private draw(): void {
    const { link, question, trouble } = this.desk;
    this.root.hidden = link === 'none';
    this.root.dataset['link'] = question ? 'waits' : link;
    this.root.replaceChildren(
      el('span', { class: 'lamp', 'aria-hidden': 'true' }),
      el('span', {}, question ? `Press PROG now to approve ${question}.` : this.note ?? WORDS[link] ?? trouble),
      ...(question ? [el('button', { type: 'button', id: 'stop', onclick: () => this.desk.dabao?.waits?.leave() }, "Don't press")] : []));
  }
}
