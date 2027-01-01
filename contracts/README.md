# Contracts

Eight Soroban contracts in Rust. They run on Stellar testnet only and were not audited.

| Contract | What it does |
|---|---|
| [gate](gate/src/lib.rs) | The approval lock: two witnesses, one press, one upgrade. **Start here** |
| [book](book/src/lib.rs) | The approval book of the GitHub guard. It has no admin and no upgrade |
| [twin](twin/src/lib.rs) | Makes the copies: the same code and the same saved data, at new addresses |
| [coin](coin/src/lib.rs) | Stands in for a Stellar asset next to the copies, because Stellar's own asset contract can't be copied |
| [runner](runner/src/lib.rs) | Makes several calls in one transaction |
| [vault](vault/src/lib.rs) | The example: it holds one token for many people, and can be upgraded |
| [app](app/src/lib.rs) | The apps that depend on the vault: a shop, a club and a lender |
| [practice](practice/src/lib.rs) | Builds a complete example town in one transaction |

The vault is built three times from the same file: the live version, `v2-good` with one more function, and `v2-bad`, which renames the key that balances are saved under. The vault's own tests pass with the bad version too, because a test starts with an empty vault. You can see it with `cargo test -p blast-vault --features v2-bad`.

The finished files are in [wasm](wasm). Their addresses on testnet are in the [README](../README.md#contracts-on-testnet).

## Build and upload

The contracts are on testnet already, so you need this only after changing them. You need [Rust](https://rustup.rs) and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli).

```bash
scripts/build-contracts.ps1   # compiles the contracts from source and tests them
npm run deploy                # uploads what testnet doesn't have yet, and writes the addresses into the code
npm run deploy -- --check     # compares testnet with the files in contracts/wasm
```

On other systems than Windows, use `stellar contract build` and `cargo test` in this folder.
