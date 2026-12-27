"""Looks inside a finished .uf2 file: is the approval code there, and is the standard command line gone?

    python firmware/check.py firmware/approver.uf2
"""
import hashlib
import struct
import sys

MUST_HAVE = [b"br-approve", b"BR|TOUCH|", b"BR|STOPPED|", b"BLAST-RADIUS-K1", b"nobody pressed the button"]
MUST_NOT_HAVE = [b"\\Users\\", b"Command not recognized", b"bogomips", b"RRAM written"]
START, END = 0x6006_0000, 0x600A_0000  # the place where Baochip's boot loader expects a program

data = open(sys.argv[1], "rb").read()
code = bytearray()
for at in range(0, len(data), 512):
    magic, _, _, address, size = struct.unpack("<5I", data[at : at + 20])
    assert magic == 0x0A324655, "this is not a UF2 file"
    assert START <= address and address + size <= END, f"writes outside its place: {address:#x}"
    code += data[at + 32 : at + 32 + size]
missing = [w for w in MUST_HAVE if w not in code]
extra = [w for w in MUST_NOT_HAVE if w in code]
if missing or extra:
    sys.exit(f"WRONG FILE. Missing: {missing}. Should not be there: {extra}")
print(f"ok: {len(code)} bytes, SHA-256 {hashlib.sha256(data).hexdigest()}")
