# Guide

How to use Blast Radius for your own contract and your own project. New here? [The film](film.md) explains the idea in six minutes.

- [Crash-test your contract](#crash-test-your-contract)
- [Lock your contract, on testnet](#lock-your-contract-on-testnet)
- [Guard your GitHub project](#guard-your-github-project)

## Crash-test your contract

The easiest way is the [live page](https://suryaxyz-art.github.io/blast-radius/): open **Test your own contract** there. This is the same for the command line:

```bash
npm run build
npm run blast -- <contract> --sabotage          # broken code, to see whether the alarm works
npm run blast -- <contract> --code <hash>       # new code that is already uploaded
npm run blast -- <contract> --wasm new.wasm --tests tests.json --json report.json
npm run blast -- <contract> --code <hash> --quick   # only the first look, in a few seconds
```

Contracts are looked up on mainnet. Add `--network testnet` for one that lives on testnet. The copies and all transactions are always on testnet, and play money pays for them. Uploading code is a normal step before every upgrade and does not change your contract. The exit code is 0 (holds), 1 (breaks), 2 (a person should look, or no verdict) or 3 (could not run), so it can stop a build.

### Add your own calls

Real calls get old, so add the ones you care about. Values use the names from the contract. `after` holds the steps you run right after the upgrade, such as `migrate`. Add at least one call that changes something, such as a withdrawal. Plain questions alone never give a pass.

```json
{
  "after": [{ "contract": "C…", "function": "migrate", "args": {} }],
  "calls": [
    { "label": "small withdrawal", "contract": "C…", "function": "withdraw", "args": { "user": "G…", "amount": "10000000" } }
  ]
}
```

## Lock your contract, on testnet

The lock fits contracts with a function `upgrade(new_wasm_hash, operator)`, like the ones from OpenZeppelin.

1. On the page, open **Lock your own contract**, then **Make a new lock**. It needs your board and the public addresses of three people: a developer and two witnesses.
2. Make the lock the admin of your contract: when you deploy it, or later with the function that your contract has for that.
3. The developer uploads the new code and proposes it. This runs the crash test first. If something breaks, nothing is proposed.

   ```bash
   PROPOSER_SECRET=S… npm run blast -- propose <lock> <contract> --code <hash> --json report.json
   ```
4. Each witness repeats exactly the same calls on another computer, and signs only if nothing breaks. [.github/workflows/witness.yml](../.github/workflows/witness.yml) does that on GitHub's computers.

   ```bash
   WITNESS_SECRET=S… npm run blast -- witness <lock> --plan report.json
   ```
5. The page shows all of this live. The owner reads the proposal, presses the button and opens the lock.

In PowerShell, write the secret like this: `$env:WITNESS_SECRET='S…'; npm run blast -- witness …`

## Guard your GitHub project

On the page, go to **GitHub guard**, type your project and follow the five steps. The project must be public, because the page reads GitHub without a login. The address of the page then leads back to your project, so you can keep it as a bookmark.

### Let the guard start by itself

Since December 2026, GitHub blocks the trigger `pull_request_target` in public projects, and the guard needs it to notice a new pull request. The gate stays closed without it, but the guard notices a pull request late, or when somebody writes `/pressed` under it. Allow the trigger for this one file:

1. On GitHub, open **Settings** of the project. On the left, under **Actions**, choose **Policies**, and make a new policy.
2. Set it to **Active**, and target only the workflow `.github/workflows/owner-button.yml`.
3. Restrict the events, and allow exactly these five: `pull_request_target`, `push`, `issue_comment`, `schedule` and `workflow_dispatch`.

All other workflows keep GitHub's protection. GitHub blocks this trigger because it is dangerous when a workflow runs code from a pull request. The guard never does that: it downloads no code, and only reads fingerprints. [GitHub explains the policy here](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).

A computer that publishes the project can ask before it starts:

```bash
npm run blast -- guard <owner/name> --book <address>
```

It exits with 1 when a change has no press. Give it the address of the approval book yourself, because a thief could change the one in the project.

| Somebody tries to | What happens |
|---|---|
| merge with a stolen account | GitHub refuses, because nobody pressed |
| add a commit after the press | The gate closes again |
| bring back an old version | That needs its own press |
| press on another board | Stellar refuses the signature |
| weaken the guard in a pull request | GitHub runs the guard from the main branch, and this change needs a press too |
| switch the guard off with the owner's account | **This works.** But nobody can fake a press, so the page shows the change in red, and the lock on Stellar stays closed |
