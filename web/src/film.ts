import { $ } from './dom.js';

/** A click on a part of the film starts it there. While the film runs, its part is marked. */
export function openFilm(): void {
  const player = $<HTMLVideoElement>('#player');
  const parts = [...document.querySelectorAll<HTMLButtonElement>('#tracks button')];
  const start = (part: HTMLButtonElement) => Number(part.dataset.at);
  for (const part of parts) {
    part.addEventListener('click', () => {
      player.currentTime = start(part);
      // When a browser doesn't start it, the visitor can still press play.
      player.play().catch(() => {});
    });
  }
  player.addEventListener('timeupdate', () => {
    const now = parts.findLast((part) => start(part) <= player.currentTime);
    for (const part of parts) {
      if (part === now) part.setAttribute('aria-current', 'true');
      else part.removeAttribute('aria-current');
    }
  });
}
