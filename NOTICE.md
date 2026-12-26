# Notice

RT880 Console is a changed version of Ferrite Console 0.9.18, and is built with code from Ferrite (its main branch, after 0.9.18).

Built from Ferrite by Alex Harvey (https://ferritefw.dev). Unofficial: not supported by the Ferrite project.

Required Notice: Copyright 2026 Alex Harvey (https://ferritefw.dev)

- **Licence:** PolyForm Noncommercial 1.0.0, for the original and for the changes: [LICENSE.md](LICENSE.md), https://polyformproject.org/licenses/noncommercial/1.0.0. Anyone you pass a copy to must get these terms (or that address) and the Required Notice line above.
- **The changes** are by timmchugh11, 2026: support for the Radtel RT-880 without GPS, and what makes this an app of its own. [docs/PRIVATE-AND-PUBLIC.md](docs/PRIVATE-AND-PUBLIC.md) lists them.
- **Upstream:** https://github.com/FerriteFW/console at 6edd305 (0.9.18 and the four commits after it), and https://github.com/FerriteFW/ferrite at 311d29e2 (312 commits after v0.9.18) with `patches/ferrite-radio-rt880.patch`.
- **The bootloader's protocol** (`core/src/rt880boot.rs`) is known from [fagci's rt880-fw](https://github.com/fagci/rt880-fw) (`flash.py`), with thanks. That project has no published licence; the maintainer went ahead with credit. The code here was written anew.
- **Names and logos:** "Ferrite", "Ferrite Console" and the Ferrite logo are FerriteFW's, used here only to say where this comes from. No logo of theirs is in this app. The icon, `src/assets/brand/rt880-console.svg`, was drawn for it.
- **Other people's software, fonts and data:** `public/THIRD-PARTY-LICENSES.md`, which the app shows in About.
- **Not here:** any radio maker's firmware, calibration, flash dumps, recordings, or the SSB patch.
