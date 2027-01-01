import type { Project } from '@blast-radius/guard';

const SAVED = 'blast-radius-last-seen';

export interface Seen { at: Date; project: Project }

/** Keeps the last project that GitHub showed us, for the times when it does not answer any more questions. */
export function keepSeen(project: Project): void {
  try {
    localStorage.setItem(SAVED, JSON.stringify({ at: new Date(), project }));
  } catch {
    // No room, or not allowed. Then the page can only wait for GitHub.
  }
}

/** What this project looked like last time. Null when this browser saw another one, or nothing yet. */
export function lastSeen(name: string): Seen | null {
  try {
    const { at, project } = JSON.parse(localStorage.getItem(SAVED) ?? 'null') as { at: string; project: Project };
    if (project.name.toLowerCase() !== name.toLowerCase()) return null;
    return { at: new Date(at), project: { ...project, done: project.done.map((commit) => ({ ...commit, at: new Date(commit.at) })) } };
  } catch {
    return null;
  }
}
