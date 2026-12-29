# Engine

The first look. It finds out what new code would break, and sends nothing: it reads the contract, its live data and the real calls of the last seven days, and tries each call in a dry run with the old and the new code.

It has no server and no code that needs Node.js, so the page runs the same engine in your browser.

| File | What it does |
|---|---|
| [crash-test.ts](src/crash-test.ts) | The whole first look, from the contract to the report. **Start here** |
| [discover.ts](src/discover.ts) | Finds the real calls, also those that came through other apps |
| [tests-from.ts](src/tests-from.ts) | Groups them by app and function, and suggests questions such as `balance(user)` |
| [upgrade.ts](src/upgrade.ts) | Finds out how the contract changes its code, and who may do it |
| [runner.ts](src/runner.ts) | Packs the upgrade and a call into one transaction |
| [gateway.ts](src/gateway.ts) | Talks to Stellar's public servers |
| [trace.ts](src/trace.ts) | Reads who called whom, and the errors that an app hides |
| [spec.ts](src/spec.ts) | Reads functions, inputs and error names from the code of a contract |
| [judge.ts](src/judge.ts) | The verdict: works, breaks, hidden break, different or can't tell |
| [touched.ts](src/touched.ts) | Lists the data that a call needs. The real run copies exactly this |
| [report.ts](src/report.ts) | The report and its fingerprint |
| [replay.ts](src/replay.ts) | Runs a recorded test again, without the internet |

What comes next: the [rehearsal](../rehearsal) repeats the useful calls for real.

```bash
npx vitest run engine    # offline
```
