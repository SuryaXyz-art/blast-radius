# Lock

Everything around the approval lock: proposals, witnesses, the board and the practice town. The lock itself is a contract, the [gate](../contracts/gate).

A contract behind the lock gets new code only when **two witnesses** passed exactly this code and **a person** pressed the button for exactly this proposal.

![The lock with three bolts. A witness refused the bad code.](../docs/images/lock.jpg)

| File | What it does |
|---|---|
| [gate.ts](src/gate.ts) | Propose, be a witness, approve and upgrade. **Start here** |
| [board.ts](src/board.ts) | What a board has to do, the text protocol of the Dabao, and a stand-in without hardware |
| [practice.ts](src/practice.ts) | Builds a practice town on testnet: a vault, three apps and three people |
| [send.ts](src/send.ts) | Sends transactions, and turns a refusal into a clear answer |
| [testnet.ts](src/testnet.ts) | The addresses of our contracts. `npm run deploy` writes this file |

How to use it for your own contract: [the guide](../docs/guide.md#lock-your-contract-on-testnet).

```bash
npm run live-check     # a whole town on testnet, with nine ways to cheat, about two minutes
npm run lock-check     # a lock for a contract of your own, about two minutes
npx vitest run lock    # offline
```
