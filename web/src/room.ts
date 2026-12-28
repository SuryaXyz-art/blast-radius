import { Refused } from '@blast-radius/lock';
import type { Desk } from './desk.js';
import { el, explain, isInView } from './dom.js';

export interface Stamp { title: string; text: string; action?: { label: string; run: () => void } }

export const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
export const link = (href: string, label: string) => el('a', { href, target: '_blank', rel: 'noopener' }, label);
export const onStellar = (kind: 'tx' | 'contract', id: string, label: string, network = 'testnet') =>
  link(`https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : network}/${kind}/${id}`, label);

/** A part of the page that does one thing at a time, says what it is doing, and turns every refusal into a stamp. */
export abstract class Room {
  protected busy: string | null = null;
  protected stamp: Stamp | null = null;
  protected problem: string | null = null;

  constructor(protected readonly root: HTMLElement, protected readonly desk: Desk) {}

  /** A press on the real button means what the person is looking at. */
  protected get inView(): boolean {
    return isInView(this.root);
  }

  /** Somebody pressed, and more than one thing is waiting. To choose one here could let a stranger's change slip in. */
  protected askWhich(count: number): void {
    this.stamp = null;
    this.problem = `Your Dabao works: I felt that press. But ${count} changes are waiting. Click "Approve with the button" at the one that you want, then press again.`;
    this.draw();
  }

  protected abstract content(): (Node | null)[];

  protected async act(what: string, job: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = what;
    this.stamp = this.problem = null;
    this.draw();
    try {
      await job();
    } catch (error) {
      if (error instanceof Refused) this.stamp = { title: 'Refused', text: explain(error) };
      else this.problem = explain(error);
    }
    this.busy = null;
    this.desk.save();
    this.draw();
  }

  protected say(what: string): void {
    this.busy = what;
    this.draw();
  }

  protected draw(): void {
    const focus = document.activeElement?.id;
    this.root.setAttribute('aria-busy', String(this.busy !== null));
    this.root.replaceChildren(...this.content().filter((node) => node !== null));
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  protected drawStatus(): HTMLElement {
    return el('p', { class: 'guard-status', role: 'status' }, this.busy ?? this.problem ?? '');
  }

  protected drawStamp(stamp = this.stamp): HTMLElement | null {
    if (!stamp) return null;
    const { title, text, action } = stamp;
    return el('p', { class: 'stamp', role: 'alert' }, el('b', {}, title), el('span', {}, text), action ? this.button(`${this.root.id}-accept`, action.label, action.run) : null);
  }

  protected button(id: string, label: string, onclick: () => void, kind = ''): HTMLElement {
    return el('button', { type: 'button', id, class: kind, disabled: this.busy !== null, onclick }, label);
  }
}
