# Command line

The command `stellar-blast` does without a browser what the page does. Build once, then use it through npm:

```bash
npm run build
npm run blast -- --help
```

| You want to | Command |
|---|---|
| see an example | `npm run demo` |
| see whether the alarm works for your contract | `npm run blast -- <contract> --sabotage` |
| test new code | `npm run blast -- <contract> --wasm new.wasm` |
| propose new code at a lock | `npm run blast -- propose <lock> <contract> --code <hash> --json report.json` |
| be a witness | `npm run blast -- witness <lock> --plan report.json` |
| ask whether the owner pressed for every change | `npm run blast -- guard <owner/name> --book <address>` |

Contracts are looked up on mainnet, where they are only read. Add `--network testnet` for one that lives on testnet.

The exit code can stop a build:

| Code | A crash test | `guard` |
|---|---|---|
| 0 | holds | approved |
| 1 | breaks | not approved |
| 2 | a person should look, or no verdict | |
| 3 | could not run | could not run |

More examples: [the guide](../docs/guide.md). The code: [main.ts](src/main.ts) reads the command, [print.ts](src/print.ts) shows the report, [guard.ts](src/guard.ts) checks a project on GitHub.

```bash
npx vitest run cli    # offline
```
