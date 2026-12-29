# The film

Six minutes, in simple words, with real recordings. **[Watch it on the page](https://suryaxyz-art.github.io/blast-radius/#film)**

[![The film](images/film.gif)](https://suryaxyz-art.github.io/blast-radius/#film)

It has music and no voice, so you can read along. Everything that it says is here too.

| Starts at | Part |
|---|---|
| 0:00 | [What can go wrong?](#what-can-go-wrong) |
| 0:26 | [The problem](#the-problem) |
| 1:08 | [The crash test](#the-crash-test) |
| 2:20 | [The proof](#the-proof) |
| 2:54 | [The lock](#the-lock) |
| 3:42 | [The button](#the-button) |
| 4:06 | [The guard](#the-guard) |
| 4:58 | [Before and after](#before-and-after) |
| 5:16 | [To be honest](#to-be-honest) |
| 5:28 | [Anybody can use it](#anybody-can-use-it) |

## What can go wrong?

This vault holds the money of three people. Somebody wants to change its code. This is all you get to see:

```text
1301121f3fba456741156547eea11ac74052634cb2390feda852ca0b6bcf3cf3
```

Do you approve? Everybody's balance now says 0. One renamed word did this, and you couldn't have known.

**Blast Radius** crash-tests new code on a copy, before it breaks the real thing.

## The problem

A smart contract is a program that holds money. Its owner can swap the program inside, and the money stays. Other apps plug into it. One bad swap, and they all go down. That is the blast radius.

It has already happened, both times on other blockchains and not on Stellar:

- **$1.46 billion.** Bybit, February 2025. The signers saw a normal screen, but the real transaction swapped the code of their wallet. [Source: CertiK](https://www.certik.com/resources/blog/bybit-incident-technical-analysis)
- **$5 million.** Wasabi Protocol, April 2026. A stolen key pushed bad upgrades. [Source: Halborn](https://www.halborn.com/blog/post/explained-the-wasabi-protocol-hack-april-2026)

We found 14 Stellar contracts that swapped their code this December. This is for you if you own a contract, sign its upgrades, or build an app on it.

## The crash test

Car makers crash a copy, never your car. We do the same with new code:

1. **Copy** the contract and its apps, twice.
2. **Upgrade.** Put the new code into one copy.
3. **Send** the same calls to both.
4. **Compare.** All for real, on Stellar testnet.

The tidy-up only renames one thing. After 30 seconds of real transactions on two copies, it breaks the vault: 3 of 11 calls break, and all three apps are hit.

The sneaky one is a hidden break. The Club still says "OK", but inside, the payment failed. You would find out too late. Alice had 95 XLM, and the new code says 0. Her money is still in the vault, but the new code just can't find it.

Every line is a real transaction, and anybody can open it and check.

And good code? This version adds one new function. It holds: all 11 calls still work. Now you know before you approve.

## The proof

A test that always says "fine" is worthless. So we break the code on purpose, and the alarm has to ring.

Then we took 14 contracts from Stellar's main network. 12 could be tested, with 115 calls. With the same code again there were 0 false alarms, and with broken code, 114 of 115 alarms rang. For 9 of the 12, only reading still worked. Then the tool says so, and asks a person. [All numbers and links](proof.md#contracts-from-mainnet)

## The lock

A warning can be ignored. A lock can't. Three bolts keep the vault shut:

1. Witness 1 repeats the crash test.
2. Witness 2 repeats it, on another computer.
3. A person presses a button.

Only when all three are open, the code can change. We try to cheat and push the bad code in without any test: refused. Then a witness runs the test, and refuses too. The good code passes both witnesses, a person signs it, and the vault is upgraded. One approval works once. The next change starts from zero.

![The lock with three bolts. A witness refused the bad code.](images/lock.jpg)

## The button

It is a small board called Dabao, made by Baochip, and [our own program](../firmware) runs on it. It made its own secret key, and signs only when a finger presses. The page asks, you press, and Stellar checks the signature.

A password can be stolen from far away. A finger can't.

## The guard

The same button guards our code on GitHub. A stolen password is not enough, because every change needs a press.

Here is a real change to our real project. GitHub waits for the owner's button, and merging is blocked, even for the owner:

![GitHub refuses to merge, because the check owner-button is still waiting.](images/github-blocked.jpg)

One press, two cameras. The thumb goes down, the board signs, and Stellar writes it down. The gate opens on 29 December at 14:14, and GitHub says yes:

![The board on the desk, and GitHub after the press. The check owner-button is green.](images/one-press.jpg)

[The change on GitHub](https://github.com/SuryaXyz-art/blast-radius/pull/1) and [the press on Stellar](https://stellar.expert/explorer/testnet/tx/d58875f4cb099825fa5c0ed6d28c49f7c0407e0a796604de4614474820c45952)

Now be the thief. You even know the password. Refused: the password is right, but nobody pressed.

But read before you press. This "tidy-up" sends 10% to a stranger. The board can't read code. You can.

## Before and after

Before, you see 64 characters, and you hope. After, you see what breaks, and you decide.

Under the hood are 8 contracts in Rust, more than 200 automatic tests, 0 servers of our own, and our own firmware that waits for your finger. Every test leaves real transactions on Stellar testnet.

## To be honest

- Test network only. Nobody has audited it yet.
- A pass covers only the calls that were tested.
- Lose the board, and the lock stays shut.
- A thief in your account can turn the guard off, but can't fake a press.
- Still missing: a rescue plan for lost boards, and an audit.

[The full list](limitations.md)

## Anybody can use it

No expert needed. If you can press a button, you can protect your project.

- **Try the crash test.** [Open the page](https://suryaxyz-art.github.io/blast-radius/) and click once. No wallet, no account, about 30 seconds.
- **Lock your contract**, with two friends and one button. [How](guide.md#lock-your-contract-on-testnet)
- **Guard your project** on GitHub, in about five minutes. [How](guide.md#guard-your-github-project)

Free. Open source. Made for everybody.
