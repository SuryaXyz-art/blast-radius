# Blast Radius

**Crash-test a Stellar contract upgrade with real transactions on a real copy, see which other apps break with it, and lock the upgrade until it passes. The same button on your desk also guards the project's code on GitHub.**

Built for Stellar Hacks: Full Orbit (December 2026).

![New code hits a vault. The Shop and the Lender fall over. The Club still says OK, but it is broken inside. Below, every call has two links, one to its transaction with the old code and one to its transaction with the new code.](docs/crash.jpg)

## How to run

You need [Node.js](https://nodejs.org) 22.20 or newer. No wallet, no account, no board and no environment variables. In a copy of this repository:

```bash
npm install
npm run web
```

Open <http://localhost:5178> and press **Crash-test it**. The page copies a vault and three apps on Stellar testnet, puts a one-line "tidy-up" into one copy, and sends the same transactions to both. After about 30 seconds you see what the tidy-up does to three people and three apps. Every line links to its two transactions.

Then scroll down, build your own lock, and try to force the bad code through. Below that, type any public project on GitHub and see what is waiting there.

The same without a browser. The first four send real transactions on testnet, from accounts that they make themselves:

```bash
npm run demo         # the crash test of the page, about 35 seconds
npm run live-check   # crash test and lock, about two minutes
npm run lock-check   # a lock for a contract of your own, about two minutes
npm run guard-check  # the GitHub guard, about a minute
npm run check        # types and tests, offline
npm run replay       # shows a recorded run again, offline
```

Everything was tested on Windows 11, and the JavaScript parts also on Ubuntu 24.04. On Ubuntu, Node 22.12.0 itself crashed now and then, so take a newer one.

### What is real, and what is a stand-in

| Part | Real | Stand-in |
|---|---|---|
| Crash test | The code and the live data of every contract, the upgrade and every call. All of it happens on testnet, on copies. A dry run comes first, to find the calls that are worth sending | New accounts play the people, because nobody can sign for a stranger. In the copies, our contract `coin` plays Stellar's own asset contracts |
| Approval lock | Contracts, crash tests, signatures and upgrades on testnet | In the practice lock, one browser tab plays both witnesses |
| GitHub guard | The projects on GitHub, the guard program, the approval book and the signatures | Only in the practice shop, the page plays GitHub |
| Board | A Dabao, see [Proof](#proof) | Without one, a drawn button with a key in your browser |

### Deploy

The contracts are on testnet already, so you need this only after changing them:

```bash
scripts/build-contracts.ps1   # compiles the contracts from source and tests them
npm run deploy                # uploads what testnet doesn't have yet, and writes the addresses into the code
npm run deploy -- --check     # compares testnet with the files in contracts/wasm
```

On other systems than Windows, use `stellar contract build` and `cargo test` in `contracts/`. The page needs no server of our own. [.github/workflows/pages.yml](.github/workflows/pages.yml) builds it and puts it on GitHub Pages after every change.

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

**First a look at the live network.** It finds the real calls of the last seven days, including those that came through other apps. It tries each one with the live code, with the new code and with broken code, without sending anything. A call that can't notice broken code proves nothing, so it doesn't count.

**Then it really happens, on Stellar testnet:**

| Step | What happens |
|---|---|
| Copy | Every contract that takes part gets two copies at new addresses, with its code and its live data |
| Upgrade | One copy of each pair gets the new code, through the contract's own `upgrade` function |
| Send | The same calls go to both copies, as signed transactions |
| Compare | The verdict comes from the ledger: what worked, what failed, what was answered, and which errors an app hides |

This works for contracts on testnet and on mainnet. The contract itself is only read.

| Verdict | Meaning |
|---|---|
| Breaks | Works with the live code, fails with the new code |
| Hidden break | Says "success", but new errors appear inside |
| Different | Works, but gives another answer, such as a balance of zero |
| Works | Works the same, and the broken code was noticed |
| Can't tell | Already fails today, so it proves nothing |

It never says "holds" when only simple questions such as `admin()` could be tested. When a contract can't be copied, you get the first look, and it says so.

### 2. The approval lock

The gate is a contract that becomes the admin of your contract. It allows an upgrade only when:

1. **two witnesses** ran the same crash test on exactly this code, each with copies of their own, and nothing broke
2. **a board** signed exactly this proposal, on this network, for this gate
3. the proposal is still open and has not been used

![The lock with three bolts. A witness refused the bad code.](docs/lock.jpg)

**For your own contract**, on testnet: open **Lock your own contract** on the page. Three public addresses and your board are enough to make a lock, and nobody types a secret into the page. Then the page shows live how far a proposal is, and tells you when it is your turn to press. [How it works](#use-it-on-your-contract)

### 3. The GitHub guard

The lock protects the contract. The guard protects the code that it is made from: nothing enters the main branch of a GitHub project until its owner presses **the same button**.

![Two pull requests, each in front of its own gate. One gate is open, because the owner pressed the button. A thief with the password tries to merge the other one and is refused.](docs/guard.jpg)

1. Somebody opens a pull request. GitHub keeps it closed.
2. The owner reads the change and presses the button. The board signs exactly this step: this project, from this version to that version.
3. The signature goes into the **approval book**, a small contract on Stellar. Nobody can add a line without the board, and nobody can remove one.
4. The guard, a single file in the project, finds the approval, checks the signature itself and opens the gate.

On the page, type any public project on GitHub. The page shows what is waiting there, and keeps itself up to date. It can send you a message when somebody opens or changes a pull request, when something got in without a press, and when the guard or its rule is gone.

| Somebody tries to | What happens |
|---|---|
| merge with a stolen account | GitHub refuses, because nobody pressed |
| add a commit after the press | The gate closes again |
| bring back an old version | That needs its own press |
| press on another board | Stellar refuses the signature |
| weaken the guard in a pull request | GitHub runs the guard from the main branch, and this change needs a press too |
| switch the guard off with the owner's account | **This works.** But nobody can fake a press, so the page shows the change in red, and the lock on Stellar stays closed |

No project at hand? In a small practice shop you can be the owner and the thief. The page plays GitHub there, but every press is a real transaction, with a drawn board or with a real Dabao.

<details><summary>Guard your own project</summary>

On the page, go to **GitHub guard**, type your project and follow the four steps. The project must be public, because the page reads GitHub without a login. The address of the page then leads back to your project, so you can keep it as a bookmark.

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

**The crash test**, for real, on 29 December 2026. This is one run of the example on the page:

| Step | On testnet |
|---|---|
| Copies of the vault and its three apps, twice | [transaction](https://stellar.expert/explorer/testnet/tx/b15272e4194fa9271e2b37ce25dfdd4d4b8ba255f7c938c8e4339e66babb78dc) |
| One copy of each pair gets the new code | [transaction](https://stellar.expert/explorer/testnet/tx/a78e195233e9003c5797e3cc629b9b28f10b50a2fbe6f52bb98a62ecc0280326) |
| The copy of the vault with the new code. The page of this contract shows two versions | [`CB5KKL…G7SQ`](https://stellar.expert/explorer/testnet/contract/CB5KKLH3SHHQCUSFSA4G3NKY3SQLCYVTZQUNFPLD4R6GN6H5KFV2G7SQ) |
| Its twin with the old code | [`CDBVBU…LJEO`](https://stellar.expert/explorer/testnet/contract/CDBVBU6SJS7NQG4VRPMGKIY4WOX5SLTESU6RFBDTATX74YXYA2IULJEO) |
| Carla borrows 20 XLM, with the old code | [works](https://stellar.expert/explorer/testnet/tx/75158e9365453fee5da3ec4522e8a336e17a06e83a9e0a29604636d0ece30694) |
| The same loan, with the new code | [fails](https://stellar.expert/explorer/testnet/tx/eb4bcd18674adb4c2186b2e7ddc5a2aad7623a359fe8a290d1a9d77332a5434a) |

**With a real board**, on testnet, in December 2026. A person pressed the button on a Dabao, and that signature opened the lock. The run of 27 December used the board program that is in this repository:

| Step | 26 December | 27 December |
|---|---|---|
| The lock, which knows the key of this board | [`CB2U3K…GYFL`](https://stellar.expert/explorer/testnet/contract/CB2U3KFMPMI2D37KVHTW6TP77ANYXJGPRRZKCEEXESLIS7YCRT25GYFL) | [`CCHWSG…Q3ND`](https://stellar.expert/explorer/testnet/contract/CCHWSGOX7SX3FYB2EAFZ47QWBYFBJC5KAZ5UH4KD5XGEEXZBK2O5Q3ND) |
| The vault behind it | [`CBX3NE…3ZZF`](https://stellar.expert/explorer/testnet/contract/CBX3NEDHVDSIBKDALAWKDK6KYGXPLSPHSIDYNFFEIMI6VAU6VAVM3ZZF) | [`CADRJA…IEEK`](https://stellar.expert/explorer/testnet/contract/CADRJAQEECOVADZI7U74MMFIIHPNWP2JCQRB63LST3QZDYK6FJDKIEEK) |
| Two witnesses pass the new code | [first](https://stellar.expert/explorer/testnet/tx/3aea1415b48e597c922de000f3eacd26780e2d476c803087f55fa5ab2faa9b13), [second](https://stellar.expert/explorer/testnet/tx/ce5fd8d49a2bb321161a901db4021b00cf9336f90138e163601cbae656ab9676) | [first](https://stellar.expert/explorer/testnet/tx/fc9233227f96090245d2e61cc6a5feaeed47d25f8b4cee397c0dcc0bc7cc09b6), [second](https://stellar.expert/explorer/testnet/tx/6b27e9ed866c0949efd10497b15930e7715311554873d91e998039b1524284f3) |
| The board approves | [transaction](https://stellar.expert/explorer/testnet/tx/30ba58854e256a6f4dd50b9b6f88143fe8f376683395582a639a11ae487bed8c) | [transaction](https://stellar.expert/explorer/testnet/tx/4efd2708532eabbc5f3c260fc337a56e740457ed58527f90a63dccc96d188d70) |
| The vault is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/23b4a2c308e563de666eeb2a36e133ccf215977278c3bd010490dcf5d6d2be2f) | [transaction](https://stellar.expert/explorer/testnet/tx/71c268e6b0f86a223ddf24d763efa63959b8e62e6e0d63978888b62a08e66cef) |

**The same board at the gate**, also on 27 December. In the practice shop of the page, three presses on the Dabao approved three changes. The page plays GitHub there, but the board, the signatures and Stellar are real:

| Step | On testnet |
|---|---|
| The approval book, which knows the key of this board | [`CARHS4…HAXP`](https://stellar.expert/explorer/testnet/contract/CARHS4FCBOVHVLLDMIQIJ6TOIU4SFGLRI5THMLVRM5DARTTWZNXUHAXP) |
| Three presses, each for exactly one change | [first](https://stellar.expert/explorer/testnet/tx/5db53717a7179589aecefa80ff921e78bbf35bde1fde7cb25b10e2d3bd4ce5c8), [second](https://stellar.expert/explorer/testnet/tx/40b333c7d87bd38e31af94a5f37a36dd817e0f235238474088fbd482e8d5211e), [third](https://stellar.expert/explorer/testnet/tx/9170367672c6baf2374042e47e4f3a56cd35d271b59137702c70f4e4e3f4feee) |

**Without a board**, `npm run live-check` runs the whole product on testnet with a software stand-in for it. It builds a town, crash-tests two versions with real transactions, tries nine ways to cheat, and then opens the lock properly. One such run:

| Step | On testnet |
|---|---|
| The lock | [`CC7PVM…E4SV`](https://stellar.expert/explorer/testnet/contract/CC7PVMJ447KEH5567NPO6LYXIDUK3JNSHHFBI2KKMTPGVS5KPT4LE4SV) |
| The vault behind it | [`CDIWQK…Q43I`](https://stellar.expert/explorer/testnet/contract/CDIWQKDVLSOOJ7BFD63YIWWSN2WXFXOUD3OKPGRVRGKYHLHH5MHEQ43I) |
| A loan that fails with the bad code, on a copy | [transaction](https://stellar.expert/explorer/testnet/tx/9840d60eea219dffeb29634511b32a33ba60982bc6c34a49f596f435481a6682) |
| A witness from the command line passes the good code | [transaction](https://stellar.expert/explorer/testnet/tx/554d178eefd333d400a777bb54873568d2d4322306451e3e843dcec1cac57c36) |
| The upgrade, after two witnesses and a signature | [transaction](https://stellar.expert/explorer/testnet/tx/364d8efbdb4bf082474a2de75b9254cfde7c2b5f284dbea94953898227ffd176) |

**A lock for a contract of your own**, with `npm run lock-check`. A developer and two witnesses use only the command line, and both witnesses pass the code in the same moment. The board is the software stand-in. One such run:

| Step | On testnet |
|---|---|
| The lock, made from public addresses | [`CA3VWP…YG2J`](https://stellar.expert/explorer/testnet/contract/CA3VWPX3MWNHFVUXTPDCFZDCQ2365WUSCIDOEKTOM7SSSOIEMYH6YG2J) |
| The contract that obeys only this lock | [`CDUVBH…FKWB`](https://stellar.expert/explorer/testnet/contract/CDUVBHGKWY6LIPSFMKRPB6DHC5OFZR2WLHW3LER6QOI6VLCFSKJBFKWB) |
| The owner approves | [transaction](https://stellar.expert/explorer/testnet/tx/aaecdfb5df62f594c07d410ca9561538e3795972ec40e3f9e8d4952ff25c936c) |
| The contract is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/7e6ec9bd45348389995fab558e9649b9051cc038f19f2a5863466d70d2c5da59) |

**The GitHub guard**, with `npm run guard-check`. It runs 12 checks, and nine of them try to cheat. The guard program, the approval book and testnet are real, and only GitHub is a stand-in, so nobody needs an account. One such run:

| Step | On testnet |
|---|---|
| The approval book | [`CCZ7I2…QMDQ`](https://stellar.expert/explorer/testnet/contract/CCZ7I22OLOPHPRUQGJ3IQ3AIRFQ3KVSFP4YEZ5C2I5GRZBMOTPI6QMDQ) |
| First press, for the guard itself | [transaction](https://stellar.expert/explorer/testnet/tx/1fa979e9dbd4aa08bd05f88cc8fdcfae9c8a7b16c0c7cadbb35ac38b98a96d09) |
| Press for one pull request | [transaction](https://stellar.expert/explorer/testnet/tx/18a6484c3c98a92ea01dbc3b52e9e191a3552080d10294bdaa8c946e3948bf5d) |

**With contracts from mainnet**, on 29 December 2026, with `node scripts/survey.mjs`. It took 14 contracts that were upgraded this month, copied each with its live data to testnet, really upgraded one copy, and sent the same calls to both. 12 of 14 could be tested. One refuses the swap, and for one, none of the calls we found works on today's data.

| New code in the copy | 115 calls, sent to both copies |
|---|---|
| The same code. Are there false alarms? | **0 alarms, 0 different answers** |
| Broken code. Does the alarm work? | **114 alarms.** The last call doesn't work on a copy, not even with the old code, and the report says so |
| The previous code of the same contract | 4 alarms and 7 different answers. All 4 call functions that the previous code doesn't have |

In all three rounds, the real transactions agreed with the first look in 114 of 115 calls, and the last one is the call that doesn't work on a copy. For 9 of the 12 contracts, only read questions still worked, so the tool asks a person to look. Old calls often fail today, for example because the balance is gone. **Add your own calls to get a real answer.**

The full table, with links to the copies, is in [examples/survey-result.json](examples/survey-result.json). It is a small number of contracts on one day: evidence, not a guarantee. The original contracts were only read, and **none of this is a finding against those projects**.

## Use it on your contract

```bash
npm run build
npm run blast -- <contract> --sabotage          # broken code, to see whether the alarm works
npm run blast -- <contract> --code <hash>       # new code that is already uploaded
npm run blast -- <contract> --wasm new.wasm --tests tests.json --json report.json
npm run blast -- <contract> --code <hash> --quick   # only the first look, in a few seconds
```

Contracts are looked up on mainnet. Add `--network testnet` for one that lives on testnet. The copies and all transactions are always on testnet, and play money pays for them. Uploading code is a normal step before every upgrade and does not change your contract. The exit code is 0 (holds), 1 (breaks), 2 (a person should look, or no verdict) or 3 (could not run), so it can stop a build.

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

1. On the page, open **Lock your own contract**, then **Make a new lock**. It needs your board and the public addresses of three people: a developer and two witnesses.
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
engine/     the first look and the verdicts. No server and no Node-only code, so the page runs it in your browser
rehearsal/  the real run: copies, upgrade and transactions on testnet
lock/       proposals, witnesses, the board and the practice town
guard/      the GitHub guard: the approval book, the file for the project and the rule for GitHub
cli/        the stellar-blast command
web/        the page
contracts/  gate, approval book, twin, coin, runner, vault, app and practice, in Rust
firmware/   the approval firmware for the Dabao
```

Good places to start reading: [rehearsal/src/run.ts](rehearsal/src/run.ts), [contracts/twin/src/lib.rs](contracts/twin/src/lib.rs), [engine/src/crash-test.ts](engine/src/crash-test.ts), [contracts/gate/src/lib.rs](contracts/gate/src/lib.rs) and [guard/owner-button.mjs](guard/owner-button.mjs).

**How a copy is made.** A contract can only write its own storage. So every copy starts as our contract `twin`, takes over the saved data of the original in its constructor, and then replaces its own code with the code of the original. The address of a copy is known before it exists, so all copies already know each other: every old address in the data and in the calls is exchanged for the new one.

| Stellar tool | What it does here |
|---|---|
| Contracts that make contracts and change their own code | The copies, and the upgrade of one copy of each pair |
| RPC `sendTransaction` and `getTransaction` | Send every call for real, and read from the ledger what came out |
| RPC `getLedgerEntries` | Reads the live data for the copies. The guard reads an approval straight from storage, without any library |
| RPC `simulateTransaction` with `record_allow_nonroot` | The first look: runs the upgrade and a call together, without signatures |
| Diagnostic events | Show who called whom, and the errors that an app hides |
| RPC `getEvents` | Finds the real callers |
| Contract spec inside the code | Finds functions, inputs and error names |
| Signed authorizations | Let several people agree to one call, and let an account play each of them |
| Friendbot | Pays for everything with play money, so nobody needs a wallet |
| Soroban Rust SDK 30.0.0 and Stellar CLI 30.0.1 | The eight contracts |
| `ed25519_verify` in the lock and the approval book | Checks the signature of the board |
| JavaScript SDK 17.4.0 | Everything the page and the command line send or read |
| [Stellar Router](https://github.com/Creit-Tech/Stellar-Router-Contract) by Creit Tech | Several calls in one transaction on mainnet. Testnet uses our own small runner |
| OpenZeppelin's `upgrade(hash, operator)` | The gate fits contracts that use this shape |

| On testnet | Address |
|---|---|
| Practice: builds a town in one transaction | [`CDCJ4Q…CIJR`](https://stellar.expert/explorer/testnet/contract/CDCJ4QYCZRF452COR7XV4ONIPBGSYQNBFC3JQ7IIMZJCVBPHP3QTCIJR) |
| Workshop: makes the copies | [`CDFKQA…NAIX`](https://stellar.expert/explorer/testnet/contract/CDFKQATA2G7EXJIH4V3TYPRLT5HLDAAGMHO3FJ56SSQQB3MGSW3ONAIX) |
| Runner: several calls in one transaction | [`CBEZWI…OM3L`](https://stellar.expert/explorer/testnet/contract/CBEZWINPITMWHWBZEP42W7W44EXT6YNPM3JVN2SQOVWXH35U2JL2OM3L) |
| Vault on the page | [`CDGWE3…5LWZ`](https://stellar.expert/explorer/testnet/contract/CDGWE3TV5IEMPTGBMHVXC5IFU5PQRASMEDBQCFCZVLZUMC2PM3DA5LWZ) |
| Its lock | [`CA7FNE…Z3FH`](https://stellar.expert/explorer/testnet/contract/CA7FNET2EI6BKV4JO7SSVG7YMBXHNF5DCFMZX2GSTB2QIANYEVKHZ3FH) |
| Shop | [`CDT47K…Q4LI`](https://stellar.expert/explorer/testnet/contract/CDT47KH3CKPJLOYKJLMI6JVOESJWEFPM6TWTB5KJANFFPV7XLK5VQ4LI) |
| Club | [`CC24DR…LTQ6`](https://stellar.expert/explorer/testnet/contract/CC24DRNHZFIS57DDCXIAZ4FOKPC3JDJVJY5WEOOIR5C6DVKSODLRLTQ6) |
| Lender | [`CAAL5D…TQ6R`](https://stellar.expert/explorer/testnet/contract/CAAL5DWOBEIMJEDKJBFA6273VZJXCP6DDQHULVCW3HAA4XOR5AGNTQ6R) |

## What is unfinished or simplified

- **Not audited, testnet only.** The code that sends transactions refuses to run on mainnet.
- One real run sends at most 16 calls, the most serious ones first, and makes at most 96 copies. The other calls keep the verdict of the first look.
- A copy is not the original. It lives at a new address and at the time of testnet, and new accounts sign for it. A contract with a fixed address or date inside its code can behave differently. Then the old code fails on its copy too, and the report says so.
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
