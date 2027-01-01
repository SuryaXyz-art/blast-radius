# Limitations

What is unfinished, simplified or not protected.

- **Not audited, testnet only.** The code that sends transactions refuses to run on mainnet.
- One real run sends at most 16 calls, the most serious ones first, and makes at most 96 copies. If a call that changes something does not fit or could not be sent, the result is "a person should look". Plain questions that do not fit keep the verdict of the first look.
- A copy is not the original. It lives at a new address and at the time of testnet, and new accounts sign for it. A contract with a fixed address or date inside its code can behave differently. Then the old code fails on its copy too, and the report says so.
- The guard runs on this repository since 29 December 2026. Before that, it was only tested with a stand-in for GitHub.
- The lock has no emergency exit. If the board is lost, the contract can't be upgraded any more. A real version needs a slow recovery path.
- In the practice lock, the keys of both witnesses are in one browser tab. A real lock never sees them: its witnesses use the command line or GitHub Actions.
- The lock must be able to become the admin in one step. A contract whose new owner has to accept first does not fit yet.
- The witnesses are trusted: the gate checks who they are, not whether they really ran the test.
- The gate carries out the upgrade only, not the steps after it, such as `migrate`.
- The Dabao has no screen, and its key is not encrypted. Somebody who takes the board can read it.
- The board was tested with one Dabao, on one Windows PC.
- The guard can't be stronger than GitHub. The owner can switch it off, and so can a thief with the owner's account. Somebody who may push branches to the project can also set a false green mark with a workflow of their own. But only the board can write into the approval book. The page and `stellar-blast guard` read that book, not GitHub's mark.
- In a public project, GitHub blocks the trigger that tells the guard about a new pull request, until the owner [allows it](guide.md#let-the-guard-start-by-itself). Without that, nothing gets in, but the guard notices a pull request late, or when somebody writes `/pressed` under it.
- The page reads GitHub without a login, and then GitHub answers only 60 questions per hour. After that, the page shows the last list that this browser saw, with its time. A press still works, for exactly the version in that list.
- The guard covers the main branch, not tags and releases. It looks at the last eight changes, and it does not notice when the whole history is set back to an older version that was approved.
- The board can't show which change it signs, so a virus on the owner's computer could ask for a press for another one. The page and Stellar show afterwards which gate has opened.
- The page is hosted on Vercel, so somebody who gets into that account could change it. For a real project, press from a copy of the page on your own computer.
- An approval names a version by Git's own fingerprint, which is SHA-1. It stays on Stellar for about 180 days unless somebody renews it. Testnet is also wiped from time to time. Then a project needs a new book: switch the rule off, take the guard file out, and set the guard up again.
- A pass covers only the calls that were tested, and at least one of them must change something. It does not replace an audit.
- Stellar's public servers remember about seven days. A quieter app can be missed, and so can a call without any event.
- Contracts with a delay before upgrades, and Protocol 28 fleets, are refused with a clear message.
