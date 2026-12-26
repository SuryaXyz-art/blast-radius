// A stand-in for GitHub. It keeps one project in memory, calculates the same fingerprints as Git, and answers on the
// few addresses that the guard uses. Its merge button obeys the rule from guard/src/workflow.ts, as GitHub describes it.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { RULE } from '../dist/index.js';

export const PROJECT = 515646831;
export const NAME = 'demo/shop';

const fingerprint = (type, body) => createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest();

/** Git's fingerprint of a folder with these files. */
export function treeHash(files) {
  const folders = {};
  const entries = [];
  for (const [path, text] of Object.entries(files)) {
    const [name, ...rest] = path.split('/');
    if (rest.length > 0) (folders[name] ??= {})[rest.join('/')] = text;
    else entries.push({ order: name, line: `100644 ${name}\0`, hash: fingerprint('blob', Buffer.from(text)) });
  }
  // Git sorts a folder as if its name ended with a slash.
  for (const [name, inside] of Object.entries(folders)) entries.push({ order: `${name}/`, line: `40000 ${name}\0`, hash: Buffer.from(treeHash(inside), 'hex') });
  entries.sort((a, b) => Buffer.compare(Buffer.from(a.order), Buffer.from(b.order)));
  return fingerprint('tree', Buffer.concat(entries.flatMap(({ line, hash }) => [Buffer.from(line), hash]))).toString('hex');
}

/** Lines that are in `a` but not in `b`. */
const only = (a = '', b = '') => {
  const rest = b.split('\n');
  return a.split('\n').filter((line) => line !== '' && !(rest.includes(line) && rest.splice(rest.indexOf(line), 1))).length;
};

export async function fakeGitHub() {
  const commits = new Map();
  const branches = new Map();
  const pulls = new Map();
  const statuses = new Map();
  /** The rules that are switched on. A thief with the owner's account can take them away. */
  const rules = structuredClone(RULE.rules);

  const add = (branch, parents, title, files, author) => {
    const at = new Date(Date.UTC(2026, 11, 1) + commits.size * 60_000).toISOString();
    const sha = createHash('sha1').update(JSON.stringify([parents, title, files, at])).digest('hex');
    commits.set(sha, { sha, parents, title, files, author, at });
    branches.set(branch, sha);
    return sha;
  };
  const sha = (ref) => branches.get(ref) ?? ref;
  const files = (ref) => commits.get(sha(ref)).files;
  const tree = (ref) => treeHash(files(ref));
  /** A commit and everything before it, newest first. */
  const past = (ref) => {
    const found = new Set();
    for (const list = [sha(ref)]; list.length > 0;) {
      const next = list.pop();
      if (!found.has(next)) list.push(...commits.get((found.add(next), next)).parents);
    }
    return [...found].sort((a, b) => commits.get(b).at.localeCompare(commits.get(a).at));
  };
  const missingIn = (ref, other) => past(other).filter((id) => !past(ref).includes(id));
  const common = (a, b) => past(a).find((id) => past(b).includes(id));

  /** Saves a new version on a branch. A null removes a file. */
  const commit = (branch, title, changes, author = 'demo') => {
    const next = { ...(branches.has(branch) ? files(branch) : {}), ...changes };
    for (const [path, text] of Object.entries(changes)) if (text === null) delete next[path];
    return add(branch, branches.has(branch) ? [sha(branch)] : [], title, next, author);
  };
  commit('main', 'Nothing yet', {});

  const show = (id) => {
    const { parents, title, author, at } = commits.get(id);
    return {
      sha: id, html_url: `https://github.com/${NAME}/commit/${id}`, author: { login: author }, parents: parents.map((parent) => ({ sha: parent })),
      commit: { message: title, tree: { sha: tree(id) }, author: { name: author }, committer: { date: at } },
    };
  };
  const showPull = ([number, { branch, title, author, base, state }]) => ({
    number, title, state, html_url: `https://github.com/${NAME}/pull/${number}`, user: { login: author },
    head: { sha: sha(branch) }, base: { ref: base, repo: { default_branch: 'main' } },
  });
  const compare = (head) => {
    const [old, now] = [files(common('main', head)), files(head)];
    const changed = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((path) => old[path] !== now[path]).sort();
    return {
      behind_by: missingIn(head, 'main').length, base_commit: show(sha('main')), commits: missingIn('main', head).reverse().map(show),
      files: changed.map((filename) => {
        const [additions, deletions] = [only(now[filename], old[filename]), only(old[filename], now[filename])];
        return { filename, status: old[filename] === undefined ? 'added' : now[filename] === undefined ? 'removed' : 'modified', sha: 'x', additions, deletions, changes: additions + deletions, patch: '@@' };
      }),
    };
  };
  const answer = (path, query) => {
    if (path === '') return { id: PROJECT, full_name: NAME, default_branch: 'main', html_url: `https://github.com/${NAME}` };
    if (path === '/pulls') return [...pulls].filter(([, pull]) => pull.state === 'open' && pull.base === (query.get('base') ?? pull.base)).reverse().slice(0, Number(query.get('per_page'))).map(showPull);
    if (path === '/rules/branches/main') return rules;
    if (path === '/commits') return past(query.get('sha')).slice(0, Number(query.get('per_page'))).map(show);
    const [, what, id] = /^\/(pulls|compare|git\/commits|commits)\/(?:main\.\.\.)?(\w+)(?:\/status)?$/.exec(path) ?? [];
    if (what === 'pulls' && pulls.has(Number(id))) return showPull([Number(id), pulls.get(Number(id))]);
    if (what === 'compare') return compare(id);
    if (what === 'git/commits') return show(id).commit;
    if (what === 'commits') return { statuses: statuses.has(id) ? [statuses.get(id)] : [] };
    return null;
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://x');
    const send = (code, body) => { response.writeHead(code, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body)); };
    try {
      if (url.pathname.startsWith('/raw/')) {
        const [, , , , commitId, ...path] = url.pathname.split('/');
        const text = files(commitId)[path.join('/')];
        return text === undefined ? send(404, 'Not found') : send(200, text);
      }
      const path = url.pathname.replace(`/repos/${NAME}`, '');
      if (request.method === 'POST') {
        let body = '';
        for await (const part of request) body += part;
        statuses.set(path.split('/').pop(), { ...JSON.parse(body), by: 'github-actions' });
        return send(201, {});
      }
      const found = answer(path, url.searchParams);
      return found === null ? send(404, { message: 'Not Found' }) : send(200, found);
    } catch (error) {
      return send(500, { message: error.message });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    address: `http://127.0.0.1:${server.address().port}`, commit, sha, tree, statuses, rules, answer,
    /** The files of a branch or commit. */
    files,
    branch: (name) => branches.set(name, sha('main')),
    /** Goes back to the files of an old version, like "git revert". */
    goBack: (old) => add('main', [sha('main')], 'Go back', files(old), 'demo'),
    /** Opens a pull request from a new branch. */
    openPull(branch, title, author, changes, base = 'main') {
      branches.set(branch, sha(base));
      commit(branch, title, changes, author);
      const number = pulls.size + 1;
      pulls.set(number, { branch, title, author, base, state: 'open' });
      return number;
    },
    head: (number) => sha(pulls.get(number).branch),
    status: (number) => statuses.get(sha(pulls.get(number).branch)),
    /** The "Update branch" button: takes what is new in main into the pull request. */
    updateBranch(number) {
      const { branch, author } = pulls.get(number);
      const [start, main] = [files(common('main', branch)), files('main')];
      const next = { ...files(branch) };
      for (const path of new Set([...Object.keys(start), ...Object.keys(main)])) {
        if (main[path] === start[path]) continue;
        if (main[path] === undefined) delete next[path];
        else next[path] = main[path];
      }
      return add(branch, [sha(branch), sha('main')], 'Update the branch', next, author);
    },
    /** The green button on GitHub. Throws what a person would read. */
    merge(number, method = 'merge') {
      const { branch, title, author } = pulls.get(number);
      const status = statuses.get(sha(branch));
      const behind = missingIn(branch, 'main').length;
      if (rules.length > 0) {
        if (status?.state !== 'success' || status.by !== 'github-actions') throw new Error('Required status check "owner-button" is not green.');
        if (behind > 0) throw new Error('This branch is out-of-date with the base branch.');
      }
      if (behind > 0) throw new Error('The stand-in merges only what is up to date.');
      const before = sha('main');
      const after = add('main', method === 'squash' ? [before] : [before, sha(branch)], method === 'squash' ? `${title} (#${number})` : `Merge pull request #${number}`, files(branch), author);
      pulls.get(number).state = 'closed';
      return { before, after };
    },
    close: () => server.close(),
  };
}
