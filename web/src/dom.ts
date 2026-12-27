import { BlastError } from '@blast-radius/engine';

type Child = Node | string | null | false | undefined;
type Props = { class?: string; onclick?: () => void; [attribute: string]: unknown };

/** Makes an element. Text always goes in as text, so names from a contract can never run as code. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false || value === null) continue;
    if (name === 'onclick') node.addEventListener('click', value as () => void);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return node;
}

export const $ = <T extends Element>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`The page has no ${selector}`);
  return found;
};

/** Is a good part of this on the screen right now? */
export function isInView(node: Element): boolean {
  const { top, bottom, height } = node.getBoundingClientRect();
  return height > 0 && bottom > 80 && top < innerHeight - 80;
}

export const short = (id: string) => (id.length > 14 ? `${id.slice(0, 5)}…${id.slice(-4)}` : id);

/** One sentence that a person can act on. */
export function explain(error: unknown): string {
  // Every browser has its own words for "no connection".
  const offline = error instanceof Error && /failed to fetch|fetch resource|load failed|network error/i.test(error.message);
  if (offline || (error instanceof BlastError && error.code === 'NETWORK')) return 'Stellar did not answer. Check your internet, wait a minute and try again.';
  if (error instanceof Error) {
    const hint = (error as { hint?: string }).hint;
    return hint ? `${error.message} ${hint}` : error.message;
  }
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : 'Something went wrong. Try again.';
}
