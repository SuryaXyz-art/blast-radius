# Proof on Stellar testnet

Every link opens a real contract or transaction on a public explorer. You can repeat each run with the command that is named.

## The crash test

For real, on 29 December 2026. This is one run of the example on the page:

| Step | On testnet |
|---|---|
| Copies of the vault and its three apps, twice | [transaction](https://stellar.expert/explorer/testnet/tx/b15272e4194fa9271e2b37ce25dfdd4d4b8ba255f7c938c8e4339e66babb78dc) |
| One copy of each pair gets the new code | [transaction](https://stellar.expert/explorer/testnet/tx/a78e195233e9003c5797e3cc629b9b28f10b50a2fbe6f52bb98a62ecc0280326) |
| The copy of the vault with the new code. The page of this contract shows two versions | [`CB5KKL…G7SQ`](https://stellar.expert/explorer/testnet/contract/CB5KKLH3SHHQCUSFSA4G3NKY3SQLCYVTZQUNFPLD4R6GN6H5KFV2G7SQ) |
| Its twin with the old code | [`CDBVBU…LJEO`](https://stellar.expert/explorer/testnet/contract/CDBVBU6SJS7NQG4VRPMGKIY4WOX5SLTESU6RFBDTATX74YXYA2IULJEO) |
| Carla borrows 20 XLM, with the old code | [works](https://stellar.expert/explorer/testnet/tx/75158e9365453fee5da3ec4522e8a336e17a06e83a9e0a29604636d0ece30694) |
| The same loan, with the new code | [fails](https://stellar.expert/explorer/testnet/tx/eb4bcd18674adb4c2186b2e7ddc5a2aad7623a359fe8a290d1a9d77332a5434a) |

## The lock, with a real board

On testnet, in December 2026. A person pressed the button on a Dabao, and that signature opened the lock. The run of 27 December used the board program that is in this repository:

| Step | 26 December | 27 December |
|---|---|---|
| The lock, which knows the key of this board | [`CB2U3K…GYFL`](https://stellar.expert/explorer/testnet/contract/CB2U3KFMPMI2D37KVHTW6TP77ANYXJGPRRZKCEEXESLIS7YCRT25GYFL) | [`CCHWSG…Q3ND`](https://stellar.expert/explorer/testnet/contract/CCHWSGOX7SX3FYB2EAFZ47QWBYFBJC5KAZ5UH4KD5XGEEXZBK2O5Q3ND) |
| The vault behind it | [`CBX3NE…3ZZF`](https://stellar.expert/explorer/testnet/contract/CBX3NEDHVDSIBKDALAWKDK6KYGXPLSPHSIDYNFFEIMI6VAU6VAVM3ZZF) | [`CADRJA…IEEK`](https://stellar.expert/explorer/testnet/contract/CADRJAQEECOVADZI7U74MMFIIHPNWP2JCQRB63LST3QZDYK6FJDKIEEK) |
| Two witnesses pass the new code | [first](https://stellar.expert/explorer/testnet/tx/3aea1415b48e597c922de000f3eacd26780e2d476c803087f55fa5ab2faa9b13), [second](https://stellar.expert/explorer/testnet/tx/ce5fd8d49a2bb321161a901db4021b00cf9336f90138e163601cbae656ab9676) | [first](https://stellar.expert/explorer/testnet/tx/fc9233227f96090245d2e61cc6a5feaeed47d25f8b4cee397c0dcc0bc7cc09b6), [second](https://stellar.expert/explorer/testnet/tx/6b27e9ed866c0949efd10497b15930e7715311554873d91e998039b1524284f3) |
| The board approves | [transaction](https://stellar.expert/explorer/testnet/tx/30ba58854e256a6f4dd50b9b6f88143fe8f376683395582a639a11ae487bed8c) | [transaction](https://stellar.expert/explorer/testnet/tx/4efd2708532eabbc5f3c260fc337a56e740457ed58527f90a63dccc96d188d70) |
| The vault is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/23b4a2c308e563de666eeb2a36e133ccf215977278c3bd010490dcf5d6d2be2f) | [transaction](https://stellar.expert/explorer/testnet/tx/71c268e6b0f86a223ddf24d763efa63959b8e62e6e0d63978888b62a08e66cef) |

## The guard, with the same board

Also on 27 December. In the practice shop of the page, three presses on the Dabao approved three changes. The page plays GitHub there, but the board, the signatures and Stellar are real:

| Step | On testnet |
|---|---|
| The approval book, which knows the key of this board | [`CARHS4…HAXP`](https://stellar.expert/explorer/testnet/contract/CARHS4FCBOVHVLLDMIQIJ6TOIU4SFGLRI5THMLVRM5DARTTWZNXUHAXP) |
| Three presses, each for exactly one change | [first](https://stellar.expert/explorer/testnet/tx/5db53717a7179589aecefa80ff921e78bbf35bde1fde7cb25b10e2d3bd4ce5c8), [second](https://stellar.expert/explorer/testnet/tx/40b333c7d87bd38e31af94a5f37a36dd817e0f235238474088fbd482e8d5211e), [third](https://stellar.expert/explorer/testnet/tx/9170367672c6baf2374042e47e4f3a56cd35d271b59137702c70f4e4e3f4feee) |

## The guard, on GitHub itself

On 29 December 2026 the owner of this repository switched its guard on, with a press on the Dabao. The next change came as a pull request, and GitHub refused to merge it until the owner pressed again:

| Step | Link |
|---|---|
| The approval book of this repository | [`CDG4WO…KV6W`](https://stellar.expert/explorer/testnet/contract/CDG4WOZ6SJWLQJZ5ASXVJRAHI3KJ4ODZWVV7GOMDFXZ5XZBRVDRKKV6W) |
| The change that adds the guard | [commit](https://github.com/SuryaXyz-art/blast-radius/commit/3d634448c2d5e2a2a42e18c9a1dcdf95b9e89437) |
| The press for exactly this change | [transaction](https://stellar.expert/explorer/testnet/tx/f43909006783dac289aaf9693c1fba4b072af1e2052dbe88acbf9a5080726c71) |
| The first pull request behind the guard | [pull request 1](https://github.com/SuryaXyz-art/blast-radius/pull/1) |
| The press that opened the gate for it, at 14:14 | [transaction](https://stellar.expert/explorer/testnet/tx/d58875f4cb099825fa5c0ed6d28c49f7c0407e0a796604de4614474820c45952) |

![GitHub refuses to merge, because the check owner-button is still waiting.](images/github-blocked.jpg)

You can check it yourself. This asks GitHub and Stellar, and needs no account:

```bash
npm run build
npm run blast -- guard SuryaXyz-art/blast-radius --book CDG4WOZ6SJWLQJZ5ASXVJRAHI3KJ4ODZWVV7GOMDFXZ5XZBRVDRKKV6W
```

## The lock, without a board

`npm run live-check` runs the whole product on testnet with a software stand-in for it. It builds a town, crash-tests two versions with real transactions, tries nine ways to cheat, and then opens the lock properly. One such run:

| Step | On testnet |
|---|---|
| The lock | [`CC7PVM…E4SV`](https://stellar.expert/explorer/testnet/contract/CC7PVMJ447KEH5567NPO6LYXIDUK3JNSHHFBI2KKMTPGVS5KPT4LE4SV) |
| The vault behind it | [`CDIWQK…Q43I`](https://stellar.expert/explorer/testnet/contract/CDIWQKDVLSOOJ7BFD63YIWWSN2WXFXOUD3OKPGRVRGKYHLHH5MHEQ43I) |
| A loan that fails with the bad code, on a copy | [transaction](https://stellar.expert/explorer/testnet/tx/9840d60eea219dffeb29634511b32a33ba60982bc6c34a49f596f435481a6682) |
| A witness from the command line passes the good code | [transaction](https://stellar.expert/explorer/testnet/tx/554d178eefd333d400a777bb54873568d2d4322306451e3e843dcec1cac57c36) |
| The upgrade, after two witnesses and a signature | [transaction](https://stellar.expert/explorer/testnet/tx/364d8efbdb4bf082474a2de75b9254cfde7c2b5f284dbea94953898227ffd176) |

## A lock for a contract of your own

With `npm run lock-check`. A developer and two witnesses use only the command line, and both witnesses pass the code in the same moment. The board is the software stand-in. One such run:

| Step | On testnet |
|---|---|
| The lock, made from public addresses | [`CA3VWP…YG2J`](https://stellar.expert/explorer/testnet/contract/CA3VWPX3MWNHFVUXTPDCFZDCQ2365WUSCIDOEKTOM7SSSOIEMYH6YG2J) |
| The contract that obeys only this lock | [`CDUVBH…FKWB`](https://stellar.expert/explorer/testnet/contract/CDUVBHGKWY6LIPSFMKRPB6DHC5OFZR2WLHW3LER6QOI6VLCFSKJBFKWB) |
| The owner approves | [transaction](https://stellar.expert/explorer/testnet/tx/aaecdfb5df62f594c07d410ca9561538e3795972ec40e3f9e8d4952ff25c936c) |
| The contract is upgraded | [transaction](https://stellar.expert/explorer/testnet/tx/7e6ec9bd45348389995fab558e9649b9051cc038f19f2a5863466d70d2c5da59) |

## The GitHub guard, without a board

With `npm run guard-check`. It runs 12 checks, and nine of them try to cheat. The guard program, the approval book and testnet are real, and only GitHub is a stand-in, so nobody needs an account. One such run:

| Step | On testnet |
|---|---|
| The approval book | [`CCZ7I2…QMDQ`](https://stellar.expert/explorer/testnet/contract/CCZ7I22OLOPHPRUQGJ3IQ3AIRFQ3KVSFP4YEZ5C2I5GRZBMOTPI6QMDQ) |
| First press, for the guard itself | [transaction](https://stellar.expert/explorer/testnet/tx/1fa979e9dbd4aa08bd05f88cc8fdcfae9c8a7b16c0c7cadbb35ac38b98a96d09) |
| Press for one pull request | [transaction](https://stellar.expert/explorer/testnet/tx/18a6484c3c98a92ea01dbc3b52e9e191a3552080d10294bdaa8c946e3948bf5d) |

## Contracts from mainnet

On 29 December 2026, with `node scripts/survey.mjs`. It took 14 contracts that were upgraded this month, copied each with its live data to testnet, really upgraded one copy, and sent the same calls to both. 12 of 14 could be tested. One refuses the swap, and for one, none of the calls we found works on today's data.

| New code in the copy | 115 calls, sent to both copies |
|---|---|
| The same code. Are there false alarms? | **0 alarms, 0 different answers** |
| Broken code. Does the alarm work? | **114 alarms.** The last call doesn't work on a copy, not even with the old code, and the report says so |
| The previous code of the same contract | 4 alarms and 7 different answers. All 4 call functions that the previous code doesn't have |

In all three rounds, the real transactions agreed with the first look in 114 of 115 calls, and the last one is the call that doesn't work on a copy. For 9 of the 12 contracts, only read questions still worked, so the tool asks a person to look. Old calls often fail today, for example because the balance is gone. **Add your own calls to get a real answer.**

Since 1 January 2027 the tool is stricter: it looks at what a call does, not at where it comes from. In a new first look on that day, one of the other three contracts, `CAUQXH…`, also gets "a person should look", because none of its calls changes anything.

The full table, with links to the copies, is in [examples/survey-result.json](../examples/survey-result.json). It is a small number of contracts on one day: evidence, not a guarantee. The original contracts were only read, and **none of this is a finding against those projects**.
