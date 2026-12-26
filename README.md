# Blast Radius

**Crash-test a Stellar contract upgrade on live data, see which other apps break with it, and lock the upgrade until it passes.**

Built for Stellar Hacks: Full Orbit (December 2026).

![New code hits a vault. The Shop and the Lender fall over. The Club still says OK, but it is broken inside.](docs/crash.jpg)

## Try it

You need Node.js 22.12 or newer. No wallet, no account, no keys, no board.

```bash
npm install
npm run web
```

Open <http://localhost:5178> and press **Crash-test it**. In about five seconds you see what a one-line "tidy-up" does to three people and three apps on Stellar testnet. Then scroll down, build your own copy, and try to force the bad code through.

No internet? `npm run demo` replays a recorded mainnet run in the terminal.

## The problem

A Stellar contract can replace its own code while it holds other people's money. The people who approve this often see only a fingerprint or a proposal number. They can't see:

- which user actions stop working on today's data
- which **other apps** call the contract and break with it
- which calls still say "success" but fail inside

The example shows how small the cause can be. The new version renames one storage key. It compiles, its tests pass, and the change looks tidy. After the upgrade, everybody's balance reads zero.

## Who it is for

Small teams that run an upgradeable vault, token or lending contract, and the people who sign or vote on its upgrades.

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

### 3. The board

A [Baochip Dabao](https://www.crowdsupply.com/baochip/dabao) makes its own key and signs only after somebody presses its button. Our firmware accepts three commands and nothing else. The page talks to it over USB, straight from Chrome or Edge. Without a board, the page uses a software stand-in. See [firmware/](firmware/README.md).

## Proof

**With a real board**, on testnet, 26 December 2026. A person pressed the button on a Dabao, and that signature opened the lock:

| Step | On testnet |
|---|---|
| The lock, which knows the key of this board | [`CB2U3K…GYFL`](https://stellar.expert/explorer/testnet/contract/CB2U3KFMPMI2D37KVHTW6TP77ANYXJGPRRZKCEEXESLIS7YCRT25GYFL) |
| The vault behind it | [`CBX3NE…3ZZF`](https://stellar.expert/explorer/testnet/contract/CBX3NEDHVDSIBKDALAWKDK6KYGXPLSPHSIDYNFFEIMI6VAU6VAVM3ZZF) |
| Two witnesses pass the new code | [first](https://stellar.expert/explorer/testnet/tx/3aea1415b48e597c922de000f3eacd26780e2d476c803087f55fa5ab2faa9b13), [second](https://stellar.expert/explorer/testnet/tx/ce5fd8d49a2bb321161a901db4021b00cf9336f90138e163601cbae656ab9676) |
| The board approves | [transaction](https://stellar.expert/explorer/testnet/tx/30ba58854e256a6f4dd50b9b6f88143fe8f376683395582a639a11ae487bed8c) |
| The vault is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/23b4a2c308e563de666eeb2a36e133ccf215977278c3bd010490dcf5d6d2be2f) |

**Without a board**, `npm run live-check` runs the whole product on testnet with a software stand-in. It builds a town, catches the bad code, tries nine ways to cheat, and then opens the lock properly. One such run:

| Step | On testnet |
|---|---|
| The lock | [`CBVGXO…5PPD`](https://stellar.expert/explorer/testnet/contract/CBVGXOQD7SWTYRLSMAPBVO47ZD4OLQBNIQ42HDRUTO6ISRAL6WHG5PPD) |
| The vault behind it | [`CAWSJK…G7WQ`](https://stellar.expert/explorer/testnet/contract/CAWSJKDWYQB2O4IEIHY22HIMNGKJDJLUTREFUUSIORMBCOG3X6ZVG7WQ) |
| Second witness, from the command line | [transaction](https://stellar.expert/explorer/testnet/tx/9aa96b936cbf01c3083358f189fba4986bc3d38927e2133376db1be0a27d6bae) |
| The upgrade, after two witnesses and a signature | [transaction](https://stellar.expert/explorer/testnet/tx/f7f0249fca3f48d48cb73ab4738a86a86e7beac6793944834e1726d018eb52dc) |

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

<details><summary>Be the second witness, on another computer or in GitHub Actions</summary>

```bash
WITNESS_SECRET=S… npm run blast -- witness <gate> --plan report.json
```

It repeats exactly the calls of the proposal and signs only if nothing breaks. [.github/workflows/witness.yml](.github/workflows/witness.yml) does the same on GitHub's computers.
</details>

## How it is built

```text
engine/     the crash test. No server and no Node-only code, so the page runs it in your browser
lock/       proposals, witnesses, the board and the practice town (testnet only)
cli/        the stellar-blast command
web/        the page
contracts/  vault, app, gate, runner and practice, in Rust
firmware/   the approval firmware for the Dabao
```

Good places to start reading: [engine/src/crash-test.ts](engine/src/crash-test.ts), [engine/src/judge.ts](engine/src/judge.ts) and [contracts/gate/src/lib.rs](contracts/gate/src/lib.rs).

| Stellar tool | What it does here |
|---|---|
| RPC `simulateTransaction` with `record_allow_nonroot` | Runs the upgrade and the call together, without signatures |
| Diagnostic events | Show who called whom, and the errors that an app hides |
| RPC `getEvents` and `getTransaction` | Find the real callers |
| Contract spec inside the code | Finds functions, inputs and error names |
| Soroban Rust SDK 30.0.0 and Stellar CLI 30.0.1 | The five contracts |
| `ed25519_verify` in the contract | Checks the signature of the board |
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

```bash
npm run check        # types and tests, offline
npm run live-check   # the whole product on testnet, about 90 seconds
```

Contracts: `cd contracts && cargo test`, or `scripts/build-contracts.ps1` to test and build.

## What is unfinished or simplified

- **Not audited, testnet only.** The code that sends transactions refuses to run on mainnet.
- The lock has no emergency exit. If the board is lost, the contract can't be upgraded any more. A real version needs a slow recovery path.
- In the page, the keys of both witnesses are in one browser tab, for practice. Separate witnesses use the command line or GitHub Actions.
- The witnesses are trusted: the gate checks who they are, not whether they really ran the test.
- The gate carries out the upgrade only, not the steps after it, such as `migrate`.
- The Dabao has no screen, and its key is not encrypted. Somebody who takes the board can read it.
- The board was tested with one Dabao, on one Windows PC.
- A pass covers only the calls that were tested. It does not replace an audit.
- Stellar's public servers remember about seven days. A quieter app can be missed, and so can a call without any event.
- Contracts with a delay before upgrades, and Protocol 28 fleets, are refused with a clear message.

## Earlier work

All code here was written during the submission period. The firmware is a change to [xous-core](https://github.com/betrusted-io/xous-core), which belongs to its authors. The builder made other projects for the Dabao before; none of their code is used.

## License

[MIT](LICENSE). The firmware follows the Apache 2.0 license of xous-core.
