# Scripts

Run them from the main folder. The ones for testnet make and fund their own accounts with play money.

| Script | What it does | Start it with | Time |
|---|---|---|---|
| [live-check.mjs](live-check.mjs) | The whole product: builds a town, tests two versions, tries nine ways to cheat, and opens the lock properly | `npm run live-check` | 2 minutes |
| [lock-check.mjs](lock-check.mjs) | A lock for a contract of your own, with a developer, two witnesses and an owner | `npm run lock-check` | 2 minutes |
| [guard-check.mjs](guard-check.mjs) | The GitHub guard: 12 checks, nine of them try to cheat | `npm run guard-check` | 1 minute |
| [survey.mjs](survey.mjs) | Looks for false and silent alarms with contracts from mainnet | `node scripts/survey.mjs` | 20 minutes |
| [build-contracts.ps1](build-contracts.ps1) | Compiles the contracts and tests them | `scripts/build-contracts.ps1` | |
| [deploy-testnet.mjs](deploy-testnet.mjs) | Uploads what testnet doesn't have yet, and compares it with `contracts/wasm` | `npm run deploy` | |
| [make-demo-town.mjs](make-demo-town.mjs) | Builds the example town that the page opens with | `node scripts/make-demo-town.mjs` | |
| [keep-alive.mjs](keep-alive.mjs) | Keeps our contracts on testnet, which puts unused ones away after a week | `node scripts/keep-alive.mjs` | |
| [record-example.mjs](record-example.mjs) | Records a run, so that tests can repeat it offline | `node scripts/record-example.mjs` | |

Before a script that starts with `node`, run `npm run build` once.
