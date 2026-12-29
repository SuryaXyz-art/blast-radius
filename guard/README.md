# Guard

The GitHub guard. No change gets into the main branch of a project until its owner has pressed a real button for exactly this change.

1. Somebody opens a pull request. The guard gives it a mark, `owner-button`, and GitHub refuses to merge.
2. The owner reads the change and presses **PROG**. The board signs one step: from this version to that version.
3. The signature goes into the approval book, a [contract](../contracts/book) on Stellar without an admin.
4. The guard reads the book, checks the signature itself, and sets the mark to green.

![Two pull requests, each in front of its own gate. One is open, because the owner pressed the button. The other one is refused.](../docs/images/guard.jpg)

| File | What it does |
|---|---|
| [owner-button.mjs](owner-button.mjs) | The guard: one file without packages, which runs on GitHub's computers. **Start here** |
| [workflow.ts](src/workflow.ts) | Makes the workflow file for a project, and the rule for GitHub |
| [book.ts](src/book.ts) | The approval book on Stellar |
| [github.ts](src/github.ts) | Reads pull requests and the history. It has no login, and changes nothing |
| [history.ts](src/history.ts) | Marks every change in the main branch: with or without a press |
| [warnings.ts](src/warnings.ts) | Points at changes that deserve a second look |

How to set it up for your own project: [the guide](../docs/guide.md#guard-your-github-project). This repository uses it too, see [owner-button.yml](../.github/workflows/owner-button.yml).

```bash
npm run guard-check     # 12 checks on testnet, nine of them try to cheat, about a minute
npx vitest run guard    # offline
```
