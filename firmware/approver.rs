//! Blast Radius approval board.
//!
//! Signs one 32-byte message with Ed25519, and only after a person presses the button. Speaks over USB serial:
//!
//!   br-key            -> BR|KEY|<64 hex>       public key; the first call makes a new key
//!   br-approve <hex>  -> BR|TOUCH|             waiting for the button, 60 seconds
//!                        BR|SIG|<128 hex>      pressed
//!                        BR|STOPPED|           the computer sent a new line, so nothing was signed
//!   br-result <hex>   -> BR|SIG|<128 hex>      the last signature again, if it was for this message
//!                        BR|ERR|<reason>       anything else
//!
//! On this board the button also resets the USB port, so the computer may lose the connection while it is
//! pressed. That is why the last signature can be fetched again. A press that nobody asked for signs nothing.
//!
//! No other command exists in this build. The standard `peek` and `rram` commands would let anybody read the key.
//!
//! Limits: the key lies unencrypted in the chip's storage, so somebody who takes the board and loads other
//! firmware can read it. The board has no screen: it cannot show what is being approved.

use alloc::string::String;
use core::convert::TryInto;

use bao1x_api::{IoGpio, IoxValue};
use bao1x_hal::{iox::Iox, rram::Reram, sce::trng::Trng};
use ed25519_dalek::{Signer, SigningKey};
use sha2_bao1x::{Digest, Sha512};
use utralib::*;

/// Last page of the application area. This firmware does not use that area for anything else.
const KEY_OFFSET: usize = 0x3D_9000;
const MAGIC: [u8; 16] = *b"BLAST-RADIUS-K1\0";
/// magic (16), start of the public key as a check (16), secret seed (32)
const RECORD: usize = 64;

const WAIT_TICKS: usize = 30_000; // one `delay(1)` takes 2 ms here, measured on a real board
const STEADY_TICKS: usize = 40;

pub struct Approver {
    last: Option<([u8; 32], [u8; 64])>,
}

impl Approver {
    pub const fn new() -> Self { Self { last: None } }

    pub fn run(&mut self, line: &str) {
        let mut parts = line.split_whitespace();
        let result = match (parts.next(), parts.next(), parts.next()) {
            (None, _, _) => return,
            (Some("br-key"), None, _) => key().map(|k| say_hex("KEY", k.verifying_key().as_bytes())),
            (Some("br-approve"), Some(hex), None) => self.approve(hex),
            (Some("br-result"), Some(hex), None) => self.result(hex),
            _ => Err("unknown command"),
        };
        if let Err(reason) = result {
            crate::println!("BR|ERR|{}", reason);
        }
        crate::usb::flush();
    }

    fn approve(&mut self, hex: &str) -> Result<(), &'static str> {
        let message = read_message(hex)?;
        self.last = None;
        let key = key()?;
        crate::println!("BR|TOUCH|");
        crate::usb::flush();
        if !wait_for_press()? {
            crate::println!("BR|STOPPED|");
            return Ok(());
        }
        let signature = key.sign(&message).to_bytes();
        self.last = Some((message, signature));
        say_hex("SIG", &signature);
        Ok(())
    }

    fn result(&self, hex: &str) -> Result<(), &'static str> {
        let message = read_message(hex)?;
        match &self.last {
            Some((signed, signature)) if *signed == message => Ok(say_hex("SIG", signature)),
            _ => Err("nothing signed"),
        }
    }
}

fn read_message(text: &str) -> Result<[u8; 32], &'static str> {
    let mut message = [0u8; 32];
    hex::decode_to_slice(text, &mut message).map_err(|_| "need 64 hex characters")?;
    Ok(message)
}

fn say_hex(word: &str, bytes: &[u8]) {
    let mut text = String::new();
    for b in bytes {
        use core::fmt::Write;
        write!(text, "{:02x}", b).ok();
    }
    crate::println!("BR|{}|{}", word, text);
}

/// Waits for a fresh press: the button must first be up, so a button that is stuck or taped down does nothing.
/// Gives false when the computer sends a new line, for example because the person changed their mind.
fn wait_for_press() -> Result<bool, &'static str> {
    let iox = Iox::new(utra::iox::HW_IOX_BASE as *mut u32);
    // Let go of the pin, so that the button can pull it down. The USB connection stays up.
    let (port, pin) = bao1x_hal::board::setup_boot_pin(&iox);
    let is_down = || iox.get_gpio_pin_value(port, pin) == IoxValue::Low;
    let new_line = || critical_section::with(|cs| crate::USB_RX.borrow(cs).borrow().contains(&b'\r'));
    let mut waited = 0;
    let mut steady = |want_down: bool| {
        let mut same = 0;
        while same < STEADY_TICKS {
            if waited >= WAIT_TICKS {
                return Err("nobody pressed the button");
            }
            if new_line() {
                return Ok(false);
            }
            same = if is_down() == want_down { same + 1 } else { 0 };
            crate::platform::delay(1);
            waited += 1;
        }
        Ok(true)
    };
    let pressed = match steady(false) {
        Ok(true) => steady(true),
        other => other,
    };
    if pressed == Ok(true) {
        // Wait for the release, then give the computer a moment to find the board again.
        let mut held = 0;
        while is_down() && held < 10_000 {
            crate::platform::delay(1);
            held += 1;
        }
        crate::platform::delay(50);
    }
    // Drive the pin again, as the USB code expects.
    let (port, pin) = bao1x_hal::board::setup_usb_pins(&iox);
    iox.set_gpio_pin_value(port, pin, IoxValue::High);
    pressed
}

fn key() -> Result<SigningKey, &'static str> {
    if let Some(key) = load() {
        return Ok(key);
    }
    let key = SigningKey::from_bytes(&new_seed()?);
    let mut record = [0u8; RECORD];
    record[..16].copy_from_slice(&MAGIC);
    record[16..32].copy_from_slice(&key.verifying_key().as_bytes()[..16]);
    record[32..].copy_from_slice(key.as_bytes());
    Reram::new().write_slice(KEY_OFFSET, &record).map_err(|_| "could not save the key")?;
    // Read it back, so a key that did not reach the storage is never used.
    load().ok_or("could not save the key")
}

fn load() -> Option<SigningKey> {
    let mut record = [0u8; RECORD];
    for (i, b) in record.iter_mut().enumerate() {
        // safety: a read of a mapped, aligned byte in the chip's own storage
        *b = unsafe { ((utralib::HW_RERAM_MEM + KEY_OFFSET + i) as *const u8).read_volatile() };
    }
    if record[..16] != MAGIC {
        return None;
    }
    let seed: [u8; 32] = record[32..].try_into().ok()?;
    let key = SigningKey::from_bytes(&seed);
    (key.verifying_key().as_bytes()[..16] == record[16..32]).then_some(key)
}

/// Mixes 2 KB of raw noise into 32 bytes. The raw source is good for about half a bit per bit.
fn new_seed() -> Result<[u8; 32], &'static str> {
    let mut trng = Trng::new(utra::trng::HW_TRNG_BASE);
    trng.setup_raw_generation(256);
    trng.start();
    let mut hasher = Sha512::new();
    let mut previous = 0u32;
    let mut repeats = 0;
    for _ in 0..512 {
        let word = trng.get_u32().ok_or("no random numbers")?;
        if word == previous || word == 0 || word == u32::MAX {
            repeats += 1;
        }
        previous = word;
        hasher.update(word.to_le_bytes());
    }
    // In good noise this practically never happens even once.
    if repeats > 2 {
        return Err("the random numbers are broken");
    }
    let mixed = hasher.finalize();
    let mut seed = [0u8; 32];
    seed.copy_from_slice(&mixed[..32]);
    Ok(seed)
}
