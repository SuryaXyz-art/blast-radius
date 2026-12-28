# Blast Radius

**Crash-test a Stellar contract upgrade on live data, see which other apps break with it, and lock the upgrade until it passes. The same button on your desk also guards the project's code on GitHub.**

Built for Stellar Hacks: Full Orbit (December 2026).

![New code hits a vault. The Shop and the Lender fall over. The Club still says OK, but it is broken inside.](docs/crash.jpg)

## How to run

You need [Node.js](https://nodejs.org) 22.12 or newer. No wallet, no account, no board and no environment variables. In a copy of this repository:

```bash
npm install
npm run web
```

Open <http://localhost:5178> and press **Crash-test it**. In about five seconds you see what a one-line "tidy-up" does to three people and three apps on Stellar testnet. Then scroll down, build your own copy, and try to force the bad code through. Below that, two people want to change the code of a small shop. Approve one of them with the button, and then be the thief.

No internet? `npm run demo` replays a recorded mainnet run in the terminal. The other checks run without a browser too:

```bash
npm run check        # types and tests, offline
npm run live-check   # crash test and lock on testnet, about 90 seconds
npm run lock-check   # a lock for a contract of your own on testnet, about 70 seconds
npm run guard-check  # the GitHub guard on testnet, about a minute
```

Contracts: `cd contracts && cargo test`, or `scripts/build-contracts.ps1` to test and build. Everything was tested on Windows 11, and the JavaScript parts also on Ubuntu 24.04.

### What is real, and what is a stand-in

| Part | Real | Stand-in |
|---|---|---|
| Crash test | Contracts, calls and data on mainnet or testnet. Stellar simulates the upgrade, and nothing is sent | None. The example on the page is a small town of our own on testnet |
| Approval lock | Contracts, signatures and upgrades on testnet | In the practice lock, one browser tab plays both witnesses |
| GitHub guard | The guard program, the approval book and the signatures | In the small shop, the page plays GitHub |
| Board | A Dabao, see [Proof](#proof) | Without one, a drawn button with a key in your browser |

## The problem

A Stellar contract can replace its own code while it holds other people's money. The people who approve this often see only a fingerprint or a proposal number. They can't see:

- which user actions stop working on today's data
- which **other apps** call the contract and break with it
- which calls still say "success" but fail inside

The example shows how small the cause can be. The new version renames one storage key. It compiles, its tests pass, and the change looks tidy. After the upgrade, everybody's balance reads zero.

**The code itself has the same problem one step earlier.** Whoever gets into one GitHub account can change it in the name of its owner. In 2018 somebody guessed the password of one administrator and added commands that delete files to Gentoo's projects on GitHub ([report](https://wiki.gentoo.org/wiki/Project:Infrastructure/Incident_Reports/2018-06-28_Github)).

## Who it is for

Small teams that run an upgradeable vault, token or lending contract, and the people who sign or vote on its upgrades. The guard is for the owner of any public GitHub project.

## What it does

### 1. The crash test

Finds the real calls of the last seven days, including those that came through other apps, and runs each one **four times** in simulation. The upgrade and the call share one transaction, so the new code meets today's data.

| Run | Code | Question |
|---|---|---|
| Control | The live code | Does this call work today? |
| Candidate | The new code | Does it still work? |
| Sabotage | Broken code | Would this test notice a problem? |
| Recheck | The live code | Did the network change in the meantime? |

| Verdict | Meaning |
|---|---|
| Breaks | Works with the live code, fails with the new code |
| Hidden break | Says "success", but new errors appear inside |
| Different | Works, but gives another answer, such as a balance of zero |
| Works | Works the same, and the broken code was noticed |
| Can't tell | Already fails today, so it proves nothing |

It never says "holds" when only simple questions such as `admin()` could be tested.

### 2. The approval lock

The gate is a contract that becomes the admin of your contract. It allows an upgrade only when:

1. **two witnesses** ran the same list of tests on exactly this code, and nothing broke
2. **a board** signed exactly this proposal, on this network, for this gate
3. the proposal is still open and has not been used

![The lock with three bolts. A witness refused the bad code.](docs/lock.jpg)

**For your own contract**, on testnet: open **Lock a real contract instead** on the page. Three public addresses and your board are enough to make a lock, and nobody types a secret into the page. Then the page shows live how far a proposal is, and tells you when it is your turn to press. [How it works](#use-it-on-your-contract)

### 3. The GitHub guard

The lock protects the contract. The guard protects the code that it is made from: nothing enters the main branch of a GitHub project until its owner presses **the same button**.

![Two pull requests, each in front of its own gate. One gate is open, because the owner pressed the button. A thief with the password tries to merge the other one and is refused.](docs/guard.jpg)

1. Somebody opens a pull request. GitHub keeps it closed.
2. The owner reads the change and presses the button. The board signs exactly this step: this project, from this version to that version.
3. The signature goes into the **approval book**, a small contract on Stellar. Nobody can add a line without the board, and nobody can remove one.
4. The guard, a single file in the project, finds the approval, checks the signature itself and opens the gate.

The page has a small shop to try this without a GitHub account. The page plays GitHub there, but the signatures and the approval book are real. It works with a drawn board or with a real Dabao.

For a real project, the page keeps itself up to date. It can send you a message when somebody opens or changes a pull request, when something got in without a press, and when the guard or its rule is gone.

| Somebody tries to | What happens |
|---|---|
| merge with a stolen account | GitHub refuses, because nobody pressed |
| add a commit after the press | The gate closes again |
| bring back an old version | That needs its own press |
| press on another board | Stellar refuses the signature |
| weaken the guard in a pull request | GitHub runs the guard from the main branch, and this change needs a press too |
| switch the guard off with the owner's account | **This works.** But nobody can fake a press, so the page shows the change in red, and the lock on Stellar stays closed |

<details><summary>Guard your own project</summary>

On the page, go to **GitHub guard**, open **Guard a real GitHub project instead**, type your project and follow the four steps. The project must be public, because the page reads GitHub without a login. The address of the page then leads back to your project, so you can keep it as a bookmark.

A computer that publishes the project can ask before it starts:

```bash
npm run blast -- guard <owner/name> --book <address>
```

It exits with 1 when a change has no press. Give it the address of the approval book yourself, because a thief could change the one in the project.
</details>

### 4. The board

A [Baochip Dabao](https://www.crowdsupply.com/baochip/dabao) makes its own key and signs only after somebody presses its button. The lock and the guard use the same board. Our firmware accepts three commands and nothing else. The page talks to it over USB, straight from Chrome or Edge. Without a board, the page uses a software stand-in. See [firmware/](firmware/README.md).

You allow the board once, and from then on the page finds it by itself. When exactly one thing waits for you, no click is needed: press, and the page shows what is waiting. Only the next press signs it.

## Proof

**With a real board**, on testnet, in December 2026. A person pressed the button on a Dabao, and that signature opened the lock. The run of 27 December used the board program that is in this repository:

| Step | 26 December | 27 December |
|---|---|---|
| The lock, which knows the key of this board | [`CB2U3K…GYFL`](https://stellar.expert/explorer/testnet/contract/CB2U3KFMPMI2D37KVHTW6TP77ANYXJGPRRZKCEEXESLIS7YCRT25GYFL) | [`CCHWSG…Q3ND`](https://stellar.expert/explorer/testnet/contract/CCHWSGOX7SX3FYB2EAFZ47QWBYFBJC5KAZ5UH4KD5XGEEXZBK2O5Q3ND) |
| The vault behind it | [`CBX3NE…3ZZF`](https://stellar.expert/explorer/testnet/contract/CBX3NEDHVDSIBKDALAWKDK6KYGXPLSPHSIDYNFFEIMI6VAU6VAVM3ZZF) | [`CADRJA…IEEK`](https://stellar.expert/explorer/testnet/contract/CADRJAQEECOVADZI7U74MMFIIHPNWP2JCQRB63LST3QZDYK6FJDKIEEK) |
| Two witnesses pass the new code | [first](https://stellar.expert/explorer/testnet/tx/3aea1415b48e597c922de000f3eacd26780e2d476c803087f55fa5ab2faa9b13), [second](https://stellar.expert/explorer/testnet/tx/ce5fd8d49a2bb321161a901db4021b00cf9336f90138e163601cbae656ab9676) | [first](https://stellar.expert/explorer/testnet/tx/fc9233227f96090245d2e61cc6a5feaeed47d25f8b4cee397c0dcc0bc7cc09b6), [second](https://stellar.expert/explorer/testnet/tx/6b27e9ed866c0949efd10497b15930e7715311554873d91e998039b1524284f3) |
| The board approves | [transaction](https://stellar.expert/explorer/testnet/tx/30ba58854e256a6f4dd50b9b6f88143fe8f376683395582a639a11ae487bed8c) | [transaction](https://stellar.expert/explorer/testnet/tx/4efd2708532eabbc5f3c260fc337a56e740457ed58527f90a63dccc96d188d70) |
| The vault is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/23b4a2c308e563de666eeb2a36e133ccf215977278c3bd010490dcf5d6d2be2f) | [transaction](https://stellar.expert/explorer/testnet/tx/71c268e6b0f86a223ddf24d763efa63959b8e62e6e0d63978888b62a08e66cef) |

**The same board at the gate**, also on 27 December. In the small shop of the page, three presses on the Dabao approved three changes. The page plays GitHub there, but the board, the signatures and Stellar are real:

| Step | On testnet |
|---|---|
| The approval book, which knows the key of this board | [`CARHS4…HAXP`](https://stellar.expert/explorer/testnet/contract/CARHS4FCBOVHVLLDMIQIJ6TOIU4SFGLRI5THMLVRM5DARTTWZNXUHAXP) |
| Three presses, each for exactly one change | [first](https://stellar.expert/explorer/testnet/tx/5db53717a7179589aecefa80ff921e78bbf35bde1fde7cb25b10e2d3bd4ce5c8), [second](https://stellar.expert/explorer/testnet/tx/40b333c7d87bd38e31af94a5f37a36dd817e0f235238474088fbd482e8d5211e), [third](https://stellar.expert/explorer/testnet/tx/9170367672c6baf2374042e47e4f3a56cd35d271b59137702c70f4e4e3f4feee) |

**Without a board**, `npm run live-check` runs the whole product on testnet with a software stand-in. It builds a town, catches the bad code, tries nine ways to cheat, and then opens the lock properly. One such run:

| Step | On testnet |
|---|---|
| The lock | [`CBVGXO…5PPD`](https://stellar.expert/explorer/testnet/contract/CBVGXOQD7SWTYRLSMAPBVO47ZD4OLQBNIQ42HDRUTO6ISRAL6WHG5PPD) |
| The vault behind it | [`CAWSJK…G7WQ`](https://stellar.expert/explorer/testnet/contract/CAWSJKDWYQB2O4IEIHY22HIMNGKJDJLUTREFUUSIORMBCOG3X6ZVG7WQ) |
| Second witness, from the command line | [transaction](https://stellar.expert/explorer/testnet/tx/9aa96b936cbf01c3083358f189fba4986bc3d38927e2133376db1be0a27d6bae) |
| The upgrade, after two witnesses and a signature | [transaction](https://stellar.expert/explorer/testnet/tx/f7f0249fca3f48d48cb73ab4738a86a86e7beac6793944834e1726d018eb52dc) |

**A lock for a contract of your own**, with `npm run lock-check`. A developer and two witnesses use only the command line, and both witnesses pass the code in the same moment. The board is the software stand-in. One such run:

| Step | On testnet |
|---|---|
| The lock, made from public addresses | [`CD7U2C…QAYJ`](https://stellar.expert/explorer/testnet/contract/CD7U2C4TS7A3PNMKUI3ABVSEZHLPOMUHVOYMDIG3OL4U4YWUOMLDQAYJ) |
| The contract that obeys only this lock | [`CAQ4NU…RL65`](https://stellar.expert/explorer/testnet/contract/CAQ4NUFCDM7ZIG7E7LKQKBAYQARJV2NRLPVZPV3VCGBW7KQLEF2ARL65) |
| The owner approves | [transaction](https://stellar.expert/explorer/testnet/tx/eea7485225e8e87b1e327500af39ebd56b3f874b61146a43e12933b18efdce10) |
| The contract is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/3f9b1f295c6cf719561d7673e64f7447595c2de7a5c09643b08cd55aac7064d6) |

**The GitHub guard**, with `npm run guard-check`. It runs 12 checks, and nine of them try to cheat. The guard program, the approval book and testnet are real, and only GitHub is a stand-in, so nobody needs an account. One such run:

| Step | On testnet |
|---|---|
| The approval book | [`CAPIDH…GSTG`](https://stellar.expert/explorer/testnet/contract/CAPIDHBRXDIY2IUQGUQ5VW7ACRV6TBT6R62AKFZVJP3PINC7QHSLGSTG) |
| First press, for the guard itself | [transaction](https://stellar.expert/explorer/testnet/tx/1a5c652aacb236480711a06cd25525eb6c2e7f42c87e9bddfb2f91851ae19959) |
| Press for one pull request | [transaction](https://stellar.expert/explorer/testnet/tx/19688198486b8db12e3f752473936fd6df94fa55582a6c2f7e46c16d64cff91a) |

**On mainnet**, read-only, 26 December 2026, with `node scripts/survey.mjs` on 14 contracts that were upgraded this month:

| Question | Result |
|---|---|
| Does it raise false alarms? Same code, 14 contracts | **0 alarms in 120 testable calls** |
| The previous code of the same contracts, which worked days ago | 0 alarms in 120 testable calls, and 7 different answers found |
| Could it test real transactions? | On 4 of 14. On 8, only read questions still worked, so it asks a person to look. One gave no verdict and one refuses the swap |
| Code that was live for a moment between two upgrades on 24 December | 15 of 15 testable read questions break, and the tool warns that this code has no upgrade function |

The third row matters: old calls often fail today, for example because the balance is gone. **Add your own calls to get a real answer.**

The full table is in [examples/survey-result.json](examples/survey-result.json). It is a small number of contracts on one day: evidence, not a guarantee. All of it is simulated and **none of it is a finding against those projects**.

## Use it on your contract

```bash
npm run build
npm run blast -- <contract> --sabotage          # broken code, to see whether the alarm works
npm run blast -- <contract> --code <hash>       # new code that is already uploaded
npm run blast -- <contract> --wasm new.wasm --tests tests.json --json report.json
```

Uploading code is a normal step before every upgrade and does not change your contract. The exit code is 0 (holds), 1 (breaks), 2 (a person should look, or no verdict) or 3 (could not run), so it can stop a build.

<details><summary>Add your own calls</summary>

Real calls get old, so add the ones you care about. Values use the names from the contract. `after` holds the steps you run right after the upgrade, such as `migrate`.

```json
{
  "after": [{ "contract": "C…", "function": "migrate", "args": {} }],
  "calls": [
    { "label": "small withdrawal", "contract": "C…", "function": "withdraw", "args": { "user": "G…", "amount": "10000000" } }
  ]
}
```
</details>

<details><summary>Lock your contract, on testnet</summary>

The lock fits contracts with a function `upgrade(new_wasm_hash, operator)`, like the ones from OpenZeppelin.

1. On the page, open **Lock a real contract instead**, then **Make a new lock**. It needs your board and the public addresses of three people: a developer and two witnesses.
2. Make the lock the admin of your contract: when you deploy it, or later with the function that your contract has for that.
3. The developer uploads the new code and proposes it. This runs the crash test first. If something breaks, nothing is proposed.

   ```bash
   PROPOSER_SECRET=S… npm run blast -- propose <lock> <contract> --code <hash> --json report.json
   ```
4. Each witness repeats exactly the same calls on another computer, and signs only if nothing breaks. [.github/workflows/witness.yml](.github/workflows/witness.yml) does that on GitHub's computers.

   ```bash
   WITNESS_SECRET=S… npm run blast -- witness <lock> --plan report.json
   ```
5. The page shows all of this live. The owner reads the proposal, presses the button and opens the lock.

In PowerShell, write the secret like this: `$env:WITNESS_SECRET='S…'; npm run blast -- witness …`
</details>

## How it is built

```text
engine/     the crash test. No server and no Node-only code, so the page runs it in your browser
lock/       proposals, witnesses, the board and the practice town (testnet only)
guard/      the GitHub guard: the approval book, the file for the project and the rule for GitHub
cli/        the stellar-blast command
web/        the page
contracts/  vault, app, gate, approval book, runner and practice, in Rust
firmware/   the approval firmware for the Dabao
```

Good places to start reading: [engine/src/crash-test.ts](engine/src/crash-test.ts), [engine/src/judge.ts](engine/src/judge.ts), [contracts/gate/src/lib.rs](contracts/gate/src/lib.rs) and [guard/owner-button.mjs](guard/owner-button.mjs).

| Stellar tool | What it does here |
|---|---|
| RPC `simulateTransaction` with `record_allow_nonroot` | Runs the upgrade and the call together, without signatures |
| Diagnostic events | Show who called whom, and the errors that an app hides |
| RPC `getEvents` and `getTransaction` | Find the real callers |
| Contract spec inside the code | Finds functions, inputs and error names |
| RPC `getLedgerEntries` | Lets the guard read an approval straight from storage, without any library |
| Soroban Rust SDK 30.0.0 and Stellar CLI 30.0.1 | The six contracts |
| `ed25519_verify` in the lock and the approval book | Checks the signature of the board |
| JavaScript SDK 17.4.0 | Everything the page and the command line send or read |
| [Stellar Router](https://github.com/Creit-Tech/Stellar-Router-Contract) by Creit Tech | Several calls in one transaction on mainnet. Testnet uses our own small runner |
| OpenZeppelin's `upgrade(hash, operator)` | The gate fits contracts that use this shape |

| On testnet | Address |
|---|---|
| Practice: builds a town in one transaction | [`CDCJ4Q…CIJR`](https://stellar.expert/explorer/testnet/contract/CDCJ4QYCZRF452COR7XV4ONIPBGSYQNBFC3JQ7IIMZJCVBPHP3QTCIJR) |
| Runner: several calls in one transaction | [`CBEZWI…OM3L`](https://stellar.expert/explorer/testnet/contract/CBEZWINPITMWHWBZEP42W7W44EXT6YNPM3JVN2SQOVWXH35U2JL2OM3L) |
| Vault on the page | [`CDGWE3…5LWZ`](https://stellar.expert/explorer/testnet/contract/CDGWE3TV5IEMPTGBMHVXC5IFU5PQRASMEDBQCFCZVLZUMC2PM3DA5LWZ) |
| Its lock | [`CA7FNE…Z3FH`](https://stellar.expert/explorer/testnet/contract/CA7FNET2EI6BKV4JO7SSVG7YMBXHNF5DCFMZX2GSTB2QIANYEVKHZ3FH) |
| Shop | [`CDT47K…Q4LI`](https://stellar.expert/explorer/testnet/contract/CDT47KH3CKPJLOYKJLMI6JVOESJWEFPM6TWTB5KJANFFPV7XLK5VQ4LI) |
| Club | [`CC24DR…LTQ6`](https://stellar.expert/explorer/testnet/contract/CC24DRNHZFIS57DDCXIAZ4FOKPC3JDJVJY5WEOOIR5C6DVKSODLRLTQ6) |
| Lender | [`CAAL5D…TQ6R`](https://stellar.expert/explorer/testnet/contract/CAAL5DWOBEIMJEDKJBFA6273VZJXCP6DDQHULVCW3HAA4XOR5AGNTQ6R) |

## What is unfinished or simplified

- **Not audited, testnet only.** The code that sends transactions refuses to run on mainnet.
- The guard was tested with a stand-in for GitHub. It has not guarded a project on GitHub itself yet.
- The lock has no emergency exit. If the board is lost, the contract can't be upgraded any more. A real version needs a slow recovery path.
- In the practice lock, the keys of both witnesses are in one browser tab. A real lock never sees them: its witnesses use the command line or GitHub Actions.
- The lock must be able to become the admin in one step. A contract whose new owner has to accept first does not fit yet.
- The witnesses are trusted: the gate checks who they are, not whether they really ran the test.
- The gate carries out the upgrade only, not the steps after it, such as `migrate`.
- The Dabao has no screen, and its key is not encrypted. Somebody who takes the board can read it.
- The board was tested with one Dabao, on one Windows PC.
- The guard can't be stronger than GitHub. The owner can switch it off, and so can a thief with the owner's account. Somebody who may push branches to the project can also set a false green mark with a workflow of their own. But only the board can write into the approval book. The page and `stellar-blast guard` read that book, not GitHub's mark.
- The guard covers the main branch, not tags and releases. It looks at the last eight changes, and it does not notice when the whole history is set back to an older version that was approved.
- The board can't show which change it signs, so a virus on the owner's computer could ask for a press for another one. The page and Stellar show afterwards which gate has opened.
- The page is hosted on GitHub too, so a thief with that account could change it. For a real project, press from a copy of the page on your own computer.
- An approval names a version by Git's own fingerprint, which is SHA-1. It stays on Stellar for about 180 days unless somebody renews it. Testnet is also wiped from time to time. Then a project needs a new book: switch the rule off, take the guard file out, and set the guard up again.
- A pass covers only the calls that were tested. It does not replace an audit.
- Stellar's public servers remember about seven days. A quieter app can be missed, and so can a call without any event.
- Contracts with a delay before upgrades, and Protocol 28 fleets, are refused with a clear message.

## Earlier work

All code here was written during the submission period. The firmware is a change to [xous-core](https://github.com/betrusted-io/xous-core), which belongs to its authors. The builder made other projects for the Dabao before; none of their code is used.

## License

[MIT](LICENSE). The firmware follows the Apache 2.0 license of xous-core.
