#!/usr/bin/env python3
"""Writes v2.ffw, v2.pub and v2-unsigned.ffw here: a format 2 update file (ferrite-update-2, UPD-32) made by Ferrite's own
tools/ffw.py and its tests' radios (tools/test_ffw.py: both radios, a shared logo and airline table, each radio's own
text pack, two language packs), signed with test_ffw's throwaway key. Core's ffw.rs tests read it, so Console's
reader is checked against the packer's own output.

    FERRITE_DIR=../wt-ffw python3 core/tests/fixtures/ffw/make-v2.py   # Ferrite at rm08-ffw or later
"""
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
ferrite = os.environ.get("FERRITE_DIR") or os.path.join(here, "..", "..", "..", "..", "..", "ferrite")
sys.path.insert(0, os.path.join(ferrite, "tools"))
import ffw  # noqa: E402
import test_ffw  # noqa: E402

data, pub = test_ffw.make2()
m, entries, signed = ffw.check(data, pubkey_text=pub)
assert signed and ffw.models(m) == ["rt950", "rm08"]
with open(os.path.join(here, "v2.ffw"), "wb") as f:
    f.write(data)
with open(os.path.join(here, "v2.pub"), "w") as f:
    f.write(pub)
# The same, unsigned (the developer option reads it): the Node unit tests' (tests/unit/ffw.test.ts)
unsigned, _ = test_ffw.make2(sign=False)
with open(os.path.join(here, "v2-unsigned.ffw"), "wb") as f:
    f.write(unsigned)
print(ffw.describe(m, signed))
