# Rehearsal

The real run. It takes the calls that the [engine](../engine) found and makes them happen on Stellar testnet: copy, upgrade, send, compare. The original contracts are only read.

| File | What it does |
|---|---|
| [run.ts](src/run.ts) | The whole run, step by step. **Start here** |
| [copies.ts](src/copies.ts) | Plans the copies: which contracts, with which data, at which new addresses |
| [readdress.ts](src/readdress.ts) | Exchanges every old address for the new one, in the data and in the calls |
| [code.ts](src/code.ts) | Brings code to testnet that is only on the other network |
| [parts.ts](src/parts.ts) | Splits what is too big for one transaction |
| [verdict.ts](src/verdict.ts) | Compares what the ledger says about the old and the new code. If it disagrees with the first look, the worse verdict counts |

On Stellar, the contract [twin](../contracts/twin) makes the copies.

```bash
npm run demo                # one real run on testnet, less than a minute
npx vitest run rehearsal    # offline
```
