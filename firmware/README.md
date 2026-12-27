# The approval board

Firmware for the [Baochip Dabao](https://www.crowdsupply.com/baochip/dabao). It signs one 32-byte message, and only after somebody presses the button.

| File | What it is |
|---|---|
| `approver.uf2` | Ready to copy to the board |
| `approver.rs` | The approval code, to read |
| `approver.patch` | All changes to xous-core at commit `96ea02190b47568068e36793f96078f8274b035a` |
| `check.py` | Looks inside a `.uf2` file and refuses a wrong one |

## Put it on the board

**This replaces the program that is on the board now.**

1. Unplug the board. Hold **PROG**, the button nearest the USB port, while you plug it in. A drive named **BAOCHIP** appears.
2. Copy `approver.uf2` to that drive and wait until the copy ends.
3. Press **PROG** once. The drive disappears and a serial port appears.
4. Open the page in Chrome or Edge, click **Use my real Dabao**, and pick the board from the list. The browser remembers this, so from then on the page finds the board by itself.

## What it says

| You send | It answers |
|---|---|
| `br-key` | `BR\|KEY\|` and its public key. The first time, it makes a new key from its random generator |
| `br-approve <64 hex>` | `BR\|TOUCH\|`, waits 60 seconds for the button, then `BR\|SIG\|` and the signature |
| `br-result <64 hex>` | The last signature again, if it was for this message |
| anything while it waits for the button | `BR\|STOPPED\|`. The question is over, and nothing was signed |
| anything else | `BR\|ERR\|unknown command` |

On this board, PROG connects pin PC13 to ground, and the same pin switches the USB lines. So every press also cuts USB for a moment. The page then finds the board again and asks for the result.

That reset uncovered two bugs in the bare-metal code of xous-core. The patch fixes both:

- A message that was on its way when the link was cut never counted as sent, and the board waited for it forever.
- After a press while nothing was waiting, the main loop stopped listening to USB. The board looked connected but was deaf until somebody pulled the cable.

Checked on a real board on 27 December 2026: the key survives a new program, a question can be stopped, and all seven presses that the page asked for gave a valid signature. A press that nobody asked for signed nothing, and the board still answered afterwards. For the computer, the board is gone for about a quarter of a second.

## What it does and does not protect

- The key is made on the board and no command shows it. The standard command line of xous-core can read all memory, so this build leaves it out.
- The key is stored without encryption. Somebody who takes the board and loads other firmware can read it.
- There is no screen, so the board can't show what you approve. That is why the lock asks for two witnesses first.

## Build it yourself

```bash
git clone https://github.com/betrusted-io/xous-core && cd xous-core
git checkout 96ea02190b47568068e36793f96078f8274b035a
git apply --ignore-whitespace ../firmware/approver.patch
cargo xtask bao1x-baremetal-dabao --loader-feature approval-board
python ../firmware/check.py target/riscv32imac-unknown-none-elf/release/baremetal.uf2
```

Use `--loader-feature`, not `--feature`: with the wrong one the build ends well but leaves the approval code out. `check.py` notices that.
