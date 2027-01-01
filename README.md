<div align="center">

<a href="https://suryaxyz-art.github.io/blast-radius/"><picture><source media="(max-width: 600px)" srcset="docs/images/hero-phone.png"><img src="docs/images/hero.png" width="100%" alt="Blast Radius. Crash the upgrade, not the vault. New code hits a vault, and an app beside it falls over."></picture></a>

### Crash-test new code on a copy, before it breaks the real thing.

<a href="https://suryaxyz-art.github.io/blast-radius/"><img src="docs/images/button-try.png" height="48" alt="Crash-test it live"></a>&nbsp;
<a href="https://suryaxyz-art.github.io/blast-radius/#film"><img src="docs/images/button-film.png" height="48" alt="Watch the film"></a>&nbsp;
<a href="docs/guide.md"><img src="docs/images/button-guide.png" height="48" alt="Read the guide"></a>

[![Check](https://github.com/SuryaXyz-art/blast-radius/actions/workflows/check.yml/badge.svg)](https://github.com/SuryaXyz-art/blast-radius/actions/workflows/check.yml)
[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-7D00FF)](#contracts-on-testnet)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

</div>

A Stellar contract can replace its own code while it holds other people's money. Blast Radius tries the new code on a real copy first, shows which apps break with it, and lets nothing through without a press on a real button.

**Anybody can use it: you need no wallet, no account and no board.** Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail).

<picture><source media="(max-width: 600px)" srcset="docs/images/numbers-phone.png"><img src="docs/images/numbers.png" width="100%" alt="115 calls repeated, from 12 contracts on mainnet. 0 false alarms when the code stayed the same. 114 alarms when the code was broken on purpose. 1 press on a real button before anything gets in."></picture>

<div align="center">

**[Try it](#try-it-in-30-seconds)** · **[Problem](#the-problem)** · **[How it works](#how-it-works)** · **[Proof](#proof)** · **[Run it](#how-to-run)** · **[Limitations](#limitations)** · **[All documents](docs/README.md)**

</div>

## Try it in 30 seconds

1. Open **<https://suryaxyz-art.github.io/blast-radius/>** and press **Crash-test it**.
2. Watch what the new code does to three people and three apps. Every line links to its transactions.
3. Scroll down, build your own lock, and try to force the bad code through. Or type a project on GitHub and see what is waiting there.

## The problem

The people who approve new code for a contract often see only a fingerprint or a proposal number. They can't see:

- which user actions stop working on today's data
- which **other apps** call the contract and break with it
- which calls still say "success" but fail inside

In the example, the new version only renames one storage key. It compiles, the change looks tidy, and [all its own tests pass](.github/workflows/check.yml). After the upgrade, everybody's balance reads zero.

Approving without seeing is a real risk. In 2025, the signers at Bybit saw a normal screen, but the real transaction swapped the code of their wallet, and [$1.46 billion were gone](https://www.certik.com/resources/blog/bybit-incident-technical-analysis). That was not on Stellar. But Stellar contracts change their code too: we found [14 that did it in December 2026](examples/survey-contracts.json).

**Who it is for:** small teams that run an upgradeable vault, token or lending contract, and the people who sign or vote on its upgrades.

## The film

Six minutes, in simple words, with real recordings. You can also [read it](docs/film.md).

<a href="https://suryaxyz-art.github.io/blast-radius/#film"><img src="docs/images/film.gif" width="100%" alt="A preview of the film. New code breaks the vault, the lock refuses it, and a press on a real button opens the gate."></a>

## What it does

<table>
<tr>
<td width="33%" valign="top"><a href="#1-the-crash-test"><img src="docs/images/card-test.png" width="100%" alt="New code hits a copy of the vault."></a></td>
<td width="33%" valign="top"><a href="#2-the-approval-lock"><img src="docs/images/card-lock.png" width="100%" alt="A lock with three bolts: witness 1, witness 2 and your press."></a></td>
<td width="33%" valign="top"><a href="#3-the-github-guard"><img src="docs/images/card-guard.png" width="100%" alt="A pull request waits in front of a closed gate."></a></td>
</tr>
<tr>
<td valign="top"><b>Crash test</b><br>Copies the contract and the apps around it to testnet, upgrades one copy, and sends the same real calls to both.</td>
<td valign="top"><b>Approval lock</b><br>Allows an upgrade only after two witnesses repeated the test and a person pressed a button.</td>
<td valign="top"><b>GitHub guard</b><br>The same button protects the code: no change gets into the main branch without a press.</td>
</tr>
</table>

The button is a [Baochip Dabao](https://www.crowdsupply.com/baochip/dabao), a small board that makes its own key and signs only when somebody presses it. A drawn button works without one.

**What is new:**

- It also tests the **other apps** that use the contract, with calls that really happened.
- It finds the calls that still say "success" but fail inside.
- It tests itself: a call counts only when it notices broken code.
- One button guards two doors: the contract, and the code that it is made from.

## How it works

<picture><source media="(max-width: 600px)" srcset="docs/images/steps-phone.png"><img src="docs/images/steps.png" width="100%" alt="1. Copy the contract and the apps around it, twice, with their live data. 2. Upgrade one copy with the new code. 3. Send the same signed transactions to both copies. 4. Compare what the ledger says."></picture>

### 1. The crash test

It finds the real calls of the last seven days, including those that came through other apps. A first look in a dry run picks the calls that are worth sending, and tries each one with broken code too: a call that can't notice broken code proves nothing. Then it happens for real, on testnet. The upgrade goes through the contract's own `upgrade` function, every call is a signed transaction, and the verdict comes from the ledger.

| Verdict | Meaning |
|---|---|
| 🔴 **Breaks** | Works with the live code, fails with the new code |
| 🟠 **Hidden break** | Says "success", but new errors appear inside |
| 🟡 **Different** | Works, but gives another answer, such as a balance of zero |
| 🟢 **Works** | Works the same, and the broken code was noticed |
| ⚪ **Can't tell** | Already fails today, so it proves nothing |

This works for contracts on testnet and mainnet. The original is only read.

![The crash test. New code hits a vault. The Shop and the Lender fall over. The Club still says OK, but it is broken inside.](docs/images/crash.jpg)

### 2. The approval lock

The gate is a contract that becomes the admin of your contract. It allows an upgrade only when two witnesses passed exactly this code, a board signed exactly this proposal, and the proposal has not been used.

![The lock with three bolts. A witness refused the bad code.](docs/images/lock.jpg)

### 3. The GitHub guard

The lock protects the contract. The guard protects the code that it is made from. The owner reads a pull request and presses the button. The board signs this one step, from this version to that version, and the signature goes into an approval book on Stellar. A check in the project reads the book and opens the gate.

A thief with the owner's account can switch the check off, but can't fake a press, and the lock on Stellar stays closed.

This repository uses it too: the guard is [owner-button.yml](.github/workflows/owner-button.yml). On 29 December 2026, GitHub refused to merge [pull request 1](https://github.com/SuryaXyz-art/blast-radius/pull/1) until its owner pressed the button:

| Before the press | After the press |
|---|---|
| ![GitHub refuses to merge, because the check owner-button is still waiting.](docs/images/github-blocked.jpg) | ![The board on the desk, and GitHub after the press. The check owner-button is green.](docs/images/one-press.jpg) |

No project at hand? The page has a small practice shop, where you can also play the thief.

[The guide](docs/guide.md) shows how to use all three on your own contract and project.

## What is real, and what is a stand-in

| Part | Real | Stand-in |
|---|---|---|
| Crash test | The code and the live data of every contract, the upgrade and every call. All of it happens on testnet, on copies. A dry run comes first, to find the calls that are worth sending | New accounts play the people, because nobody can sign for a stranger. In the copies, our contract `coin` plays Stellar's own asset contracts |
| Approval lock | Contracts, crash tests, signatures and upgrades on testnet | In the practice lock, one browser tab plays both witnesses |
| GitHub guard | The projects on GitHub, the guard program, the approval book and the signatures | Only in the practice shop, the page plays GitHub |
| Board | A Dabao, see [Proof](#proof) | Without one, a drawn button with a key in your browser |

## Proof

| On testnet | Link |
|---|---|
| Contracts copied, with their data | [transaction](https://stellar.expert/explorer/testnet/tx/b15272e4194fa9271e2b37ce25dfdd4d4b8ba255f7c938c8e4339e66babb78dc) |
| One copy of each pair upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/a78e195233e9003c5797e3cc629b9b28f10b50a2fbe6f52bb98a62ecc0280326) |
| A loan with the old code, and the same loan with the new code | [works](https://stellar.expert/explorer/testnet/tx/75158e9365453fee5da3ec4522e8a336e17a06e83a9e0a29604636d0ece30694), [fails](https://stellar.expert/explorer/testnet/tx/eb4bcd18674adb4c2186b2e7ddc5a2aad7623a359fe8a290d1a9d77332a5434a) |
| An upgrade approved with a real Dabao | [press](https://stellar.expert/explorer/testnet/tx/4efd2708532eabbc5f3c260fc337a56e740457ed58527f90a63dccc96d188d70), [upgrade](https://stellar.expert/explorer/testnet/tx/71c268e6b0f86a223ddf24d763efa63959b8e62e6e0d63978888b62a08e66cef) |
| The guard of **this repository**, switched on with the same Dabao | [press](https://stellar.expert/explorer/testnet/tx/f43909006783dac289aaf9693c1fba4b072af1e2052dbe88acbf9a5080726c71), [change](https://github.com/SuryaXyz-art/blast-radius/commit/3d634448c2d5e2a2a42e18c9a1dcdf95b9e89437) |
| The first pull request that GitHub blocked until that press | [press](https://stellar.expert/explorer/testnet/tx/d58875f4cb099825fa5c0ed6d28c49f7c0407e0a796604de4614474820c45952), [pull request](https://github.com/SuryaXyz-art/blast-radius/pull/1) |
| A code change approved with the same Dabao, in the practice shop | [press](https://stellar.expert/explorer/testnet/tx/5db53717a7179589aecefa80ff921e78bbf35bde1fde7cb25b10e2d3bd4ce5c8) |

**With contracts from mainnet:** of 14 contracts that were upgraded in December 2026, 12 could be copied and tested. With the same code there were **0 false alarms in 115 calls**. With broken code, 114 of 115 raised the alarm, and the last call can't run on a copy at all. For 9 of the 12, only read questions still worked, so the tool asked a person to look. This is not a finding against those projects.

All runs, contracts and transactions: [docs/proof.md](docs/proof.md)

## How to run

You need [Node.js](https://nodejs.org) 22.20 or newer. There are no environment variables and no secrets.

```bash
git clone https://github.com/SuryaXyz-art/blast-radius.git
cd blast-radius
npm install
npm run web
```

Then open <http://localhost:5178>.

<details><summary><b>Without a browser: six commands</b></summary>

| Command | What it does | Network |
|---|---|---|
| `npm run demo` | The crash test of the page, less than a minute | testnet |
| `npm run live-check` | Crash test and lock, with nine ways to cheat, about two minutes | testnet |
| `npm run lock-check` | A lock for a contract of your own, about two minutes | testnet |
| `npm run guard-check` | The GitHub guard, about a minute | testnet |
| `npm run check` | Types and all tests | offline |
| `npm run replay` | Shows a recorded run again | offline |

The testnet commands make and fund their own accounts. Tested on Windows 11, and the JavaScript parts also on Ubuntu 24.04.

</details>

## Project map

Every folder has its own short guide.

<details><summary><b>All folders</b></summary>

| Folder | What is inside |
|---|---|
| [engine](engine) | The first look and the verdicts. No server and no Node-only code, so the page runs it in your browser |
| [rehearsal](rehearsal) | The real run: copies, upgrade and transactions on testnet |
| [lock](lock) | Proposals, witnesses, the board and the practice town |
| [guard](guard) | The GitHub guard: the approval book, the file for the project and the rule for GitHub |
| [cli](cli) | The `stellar-blast` command |
| [web](web) | The page |
| [contracts](contracts) | Eight contracts in Rust: gate, approval book, twin, coin, runner, vault, app and practice |
| [firmware](firmware) | The approval firmware for the Dabao |
| [scripts](scripts) | Live checks on testnet, the survey and the upload of the contracts |
| [examples](examples) | Recorded results from real contracts |
| [docs](docs) | Guide, proof, limitations and the text of the film |

</details>

Good places to start reading: [rehearsal/src/run.ts](rehearsal/src/run.ts), [contracts/twin/src/lib.rs](contracts/twin/src/lib.rs), [engine/src/crash-test.ts](engine/src/crash-test.ts), [contracts/gate/src/lib.rs](contracts/gate/src/lib.rs) and [guard/owner-button.mjs](guard/owner-button.mjs).

**How a copy is made.** A contract can only write its own storage. So every copy starts as our contract `twin`, takes over the saved data of the original in its constructor, and then replaces its own code with the code of the original. The address of a copy is known before it exists, so all copies already know each other: every old address in the data and in the calls is exchanged for the new one.

<details><summary><b>Stellar tools that it uses</b></summary>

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
</details>

### Contracts on testnet

<details><summary><b>Eight addresses</b></summary>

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

</details>

How to build and upload them: [contracts/README.md](contracts/README.md#build-and-upload)

## Limitations

- **Not audited, testnet only.** The code that sends transactions refuses to run on mainnet.
- A pass covers only the calls that were tested. It does not replace an audit.
- A copy lives at a new address and at the time of testnet, and new accounts sign for it. When even the old code fails on its copy, the report says so.
- The guard runs on this repository since 29 December 2026. Before that, it was only tested with a stand-in for GitHub.
- The lock has no emergency exit. If the board is lost, the contract can't be upgraded any more.
- The Dabao has no screen, and its key is not encrypted.

The full list: [docs/limitations.md](docs/limitations.md)

## Earlier work

All code here was written during the submission period. The firmware is a change to [xous-core](https://github.com/betrusted-io/xous-core), which belongs to its authors. The builder made other projects for the Dabao before; none of their code is used.

## Help and license

Questions and ideas are welcome as an [issue](https://github.com/SuryaXyz-art/blast-radius/issues). To change something, read [CONTRIBUTING.md](CONTRIBUTING.md) first.

[MIT](LICENSE). The firmware follows the Apache 2.0 license of xous-core.
