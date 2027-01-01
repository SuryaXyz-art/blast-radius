/** Where the guard lives in a project. */
export const GUARD_PATH = '.github/workflows/owner-button.yml';

export interface GuardFile {
  /** Address of the approval book on Stellar. */
  book: string;
  /** Public key of the only board that counts. */
  board: string;
  text: string;
}

/**
 * Everything that starts the guard. GitHub blocks `pull_request_target` in public projects until the owner allows it, and
 * a policy that allows it must name the others too, because it blocks what it does not name.
 */
export const TRIGGERS = ['pull_request_target', 'push', 'issue_comment', 'schedule', 'workflow_dispatch'];

/** The complete guard for one project, as one file. `script` is owner-button.mjs. */
export function workflowFile(script: string, { book, board, branch }: { book: string; board: string; branch: string }): string {
  const program = script.trimEnd().split(/\r?\n/).map((line) => (line === '' ? '' : `          ${line}`)).join('\n');
  return `# The owner's button, made with Blast Radius.
# A pull request can only be merged after the owner approved exactly this change with a press on a real button.
# GitHub always takes this file from the main branch, so a pull request can't change its own guard.
name: Owner's button
on:
  pull_request_target:
  push:
    branches: ['${branch}']
  # Whoever writes "/pressed" under a pull request asks the guard to look again.
  issue_comment:
    types: [created]
  schedule:
    - cron: '7,27,47 * * * *'
  workflow_dispatch:
permissions:
  contents: read
  pull-requests: read
  statuses: write
# A new look at a pull request replaces the one that is still running. Other comments must not do that.
concurrency:
  group: owner-button-\${{ github.event_name == 'issue_comment' && !contains(github.event.comment.body, '/pressed') && github.run_id || github.event.pull_request.number || github.event.issue.number || github.run_id }}
  cancel-in-progress: true
jobs:
  look:
    name: Looks for the press
    if: github.event_name != 'issue_comment' || (github.event.issue.pull_request && contains(github.event.comment.body, '/pressed'))
    runs-on: ubuntu-latest
    timeout-minutes: 25
    env:
      GITHUB_TOKEN: \${{ github.token }}
      # The approval book on Stellar, and the public key of the only button that counts.
      BOOK: ${book}
      BOARD: '${board}'
    steps:
      - run: |
          cat > "$RUNNER_TEMP/owner-button.mjs" <<'PROGRAM'
${program}
          PROGRAM
          node "$RUNNER_TEMP/owner-button.mjs"
`;
}

/** Finds the book and the board in a guard file. Null when this is not a guard. */
export function readGuardFile(text: string): GuardFile | null {
  const book = /^\s*BOOK:\s*'?(C[A-Z2-7]{55})'?\s*$/m.exec(text)?.[1];
  const board = /^\s*BOARD:\s*'?([0-9a-f]{64})'?\s*$/m.exec(text)?.[1];
  return book && board ? { book, board, text } : null;
}

/** What GitHub tells everybody about the rules of a branch. */
export interface ActiveRule {
  type: string;
  parameters?: { required_status_checks?: { context: string; integration_id?: number }[]; strict_required_status_checks_policy?: boolean };
}

/** Does GitHub really stop a change that has no press? Without all of this, the guard only watches. */
export function isEnforced(rules: ActiveRule[]): boolean {
  return rules.some(({ type }) => type === 'pull_request') && rules.some(({ type, parameters }) => type === 'required_status_checks'
    && parameters?.strict_required_status_checks_policy === true
    && parameters.required_status_checks?.some(({ context, integration_id: app }) => context === 'owner-button' && app === GITHUB_ACTIONS));
}

/** GitHub Actions, as an app. Only its word counts, not a status that somebody sets by hand. */
const GITHUB_ACTIONS = 15368;

/**
 * The rule that makes GitHub obey the guard, ready for "Import a ruleset". Nobody is on the list of people who may bypass it.
 * Rebase merging is off, because it would put versions into the main branch that nobody has approved.
 */
export const RULE = {
  name: "Owner's button",
  target: 'branch',
  enforcement: 'active',
  conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
  bypass_actors: [],
  rules: [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    {
      type: 'pull_request',
      parameters: {
        required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false,
        require_last_push_approval: false, required_review_thread_resolution: false, allowed_merge_methods: ['merge', 'squash'],
      },
    },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
        required_status_checks: [{ context: 'owner-button', integration_id: GITHUB_ACTIONS }],
      },
    },
  ],
};
