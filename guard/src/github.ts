import type { Step } from './book.js';
import { GUARD_PATH, isEnforced, readGuardFile, type ActiveRule, type GuardFile } from './workflow.js';

export type { GuardFile };

export interface FileChange {
  path: string;
  /** Where the file was before, when it was moved. */
  oldPath: string | null;
  added: number;
  removed: number;
  /** GitHub shows no lines for it: a picture, a program, or simply too much. */
  unreadable: boolean;
}

/** A pull request that wants to get into the main branch. */
export interface Change {
  number: number;
  title: string;
  author: string;
  url: string;
  /**
   * Shows exactly this step on GitHub. The page of the pull request always shows the newest version, so somebody could
   * show a harmless one there while the owner is asked to approve another.
   */
  readUrl: string;
  step: Step;
  /** The main branch has moved on since, so the pull request must be updated before anybody can approve it. */
  behind: boolean;
  files: FileChange[];
}

/** A change that is in the main branch already. */
export interface Commit {
  sha: string;
  title: string;
  author: string;
  at: Date;
  url: string;
  step: Step;
}

export interface Project {
  id: number;
  name: string;
  branch: string;
  url: string;
  guard: GuardFile | null;
  /** GitHub refuses a change without a press. False when the rule is missing or somebody has switched it off. */
  enforced: boolean;
  waiting: Change[];
  /** Even more pull requests are waiting. Only the newest ones are in the list. */
  more: boolean;
  /** Newest first. */
  done: Commit[];
}

interface ApiCommit {
  sha: string;
  html_url: string;
  author: { login: string } | null;
  parents: { sha: string }[];
  commit: { message: string; tree: { sha: string }; author: { name: string } | null; committer: { date: string } | null };
}
interface ApiPull { number: number; title: string; html_url: string; user: { login: string } | null; head: { sha: string } }
interface ApiFile { filename: string; previous_filename?: string; status: string; sha: string | null; additions: number; deletions: number; changes: number; patch?: string }
interface ApiCompare { behind_by: number; base_commit: ApiCommit; commits: ApiCommit[]; files?: ApiFile[] }

/** Git's fingerprint of a project without files, and of an empty file. */
const NO_FILES = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const EMPTY_FILE = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';
/** Without a login, GitHub answers 60 questions per hour. These limits leave room for a few looks. */
const MOST_PULLS = 6;
const MOST_COMMITS = 8;

/** Accepts "owner/name" and every address on github.com that starts with it. */
export function projectName(input: string): string {
  const found = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(input.trim());
  if (!found) throw new Error('Write the project as owner/name, or paste its address on GitHub.');
  return `${found[1]}/${found[2]}`;
}

interface ApiRepo { id: number; full_name: string; default_branch: string; html_url: string }

/** Only reads. On the page it has no token, so it sees public projects and can't change anything on GitHub. */
export class GitHub {
  constructor(private readonly api = 'https://api.github.com', private readonly files = 'https://raw.githubusercontent.com', private readonly token?: string) {}

  /** The last changes before a commit, or before now, in the main branch. */
  async history(input: string, commit?: string): Promise<{ name: string; done: Commit[] }> {
    const repo = await this.get<ApiRepo>(`/repos/${projectName(input)}`);
    const commits = await this.get<ApiCommit[]>(`/repos/${repo.full_name}/commits?sha=${encodeURIComponent(commit ?? repo.default_branch)}&per_page=40`);
    return { name: repo.full_name, done: mainLine(commits, repo.id) };
  }

  async project(input: string): Promise<Project> {
    const repo = await this.get<ApiRepo>(`/repos/${projectName(input)}`);
    const [name, branch] = [repo.full_name, encodeURIComponent(repo.default_branch)];
    const [pulls, commits] = await Promise.all([
      this.get<ApiPull[]>(`/repos/${name}/pulls?state=open&base=${branch}&per_page=${MOST_PULLS + 1}`),
      this.get<ApiCommit[]>(`/repos/${name}/commits?sha=${branch}&per_page=40`),
    ]);
    const [guard, waiting] = await Promise.all([
      this.guardFile(name, commits[0]!.sha),
      Promise.all(pulls.slice(0, MOST_PULLS).map((pull) => this.change(repo, pull))),
    ]);
    const enforced = guard !== null && isEnforced(await this.get<ActiveRule[]>(`/repos/${name}/rules/branches/${branch}?per_page=100`));
    return {
      id: repo.id, name, branch: repo.default_branch, url: repo.html_url, guard, enforced,
      waiting, more: pulls.length > MOST_PULLS, done: mainLine(commits, repo.id),
    };
  }

  private async change({ id: project, full_name: name, default_branch: branch, html_url: url }: ApiRepo, pull: ApiPull): Promise<Change> {
    const { sha } = pull.head;
    const compare = await this.get<ApiCompare>(`/repos/${name}/compare/${encodeURIComponent(branch)}...${sha}`);
    const newest = compare.commits.find((commit) => commit.sha === sha)
      // GitHub lists the first 250 commits only.
      ?? { commit: await this.get<ApiCommit['commit']>(`/repos/${name}/git/commits/${sha}`) };
    return {
      number: pull.number, title: pull.title, author: pull.user?.login ?? 'somebody', url: pull.html_url,
      readUrl: `${url}/compare/${compare.base_commit.sha}...${sha}`, behind: compare.behind_by > 0,
      step: { project, from: compare.base_commit.commit.tree.sha, to: newest.commit.tree.sha },
      files: (compare.files ?? []).map((file) => ({
        path: file.filename, oldPath: file.previous_filename ?? null, added: file.additions, removed: file.deletions,
        unreadable: file.patch === undefined && file.status !== 'removed' && file.sha !== EMPTY_FILE && !(file.status === 'renamed' && file.changes === 0),
      })),
    };
  }

  /** Asks for one exact commit, because GitHub may show the file of a branch five minutes late. */
  private async guardFile(name: string, commit: string): Promise<GuardFile | null> {
    const answer = await this.fetch(`${this.files}/${name}/${commit}/${GUARD_PATH}`);
    if (answer.status === 404) return null;
    if (!answer.ok) throw new Error(`GitHub answered with the error ${answer.status}. Try again later.`);
    return readGuardFile(await answer.text());
  }

  private async fetch(url: string, options: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(url, options);
    } catch {
      throw new Error('GitHub did not answer. Check your internet and try again.');
    }
  }

  private async get<T>(path: string): Promise<T> {
    // Without "no-cache", a browser shows answers that are up to a minute old.
    const answer = await this.fetch(`${this.api}${path}`, {
      headers: { accept: 'application/vnd.github+json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) }, cache: 'no-cache',
    });
    if (answer.ok) return await answer.json() as T;
    if (answer.status === 404) throw new Error("GitHub has no public project with this name. This page can't see private projects.");
    if (answer.status === 409) throw new Error('This project is still empty.');
    if (answer.status === 422) throw new Error('GitHub does not know this commit.');
    const reset = Number(answer.headers.get('x-ratelimit-reset'));
    if ((answer.status === 403 || answer.status === 429) && reset > 0) {
      const time = new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      throw new Error(`GitHub answers only 60 questions per hour without a login. Try again at ${time}.`);
    }
    throw new Error(`GitHub answered with the error ${answer.status}. Try again later.`);
  }
}

/** The versions that the main branch really had, one after the other. Commits inside a merged pull request are left out. */
export function mainLine(commits: ApiCommit[], project: number): Commit[] {
  const known = new Map(commits.map((commit) => [commit.sha, commit]));
  const line: Commit[] = [];
  for (let commit = commits[0]; commit && line.length < MOST_COMMITS;) {
    const before = commit.parents[0] ? known.get(commit.parents[0].sha) : undefined;
    if (commit.parents[0] && !before) break;
    line.push({
      sha: commit.sha, title: commit.commit.message.split('\n')[0]!, author: commit.author?.login ?? commit.commit.author?.name ?? 'somebody',
      at: new Date(commit.commit.committer?.date ?? 0), url: commit.html_url,
      step: { project, from: before?.commit.tree.sha ?? NO_FILES, to: commit.commit.tree.sha },
    });
    commit = before;
  }
  return line;
}
