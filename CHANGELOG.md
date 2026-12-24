# Changelog

## 0.3.0 (the source alone so far, 2026-12-24; the newest download is 0.2.0)

- **The APRS stations heard**, with firmware v0.88: the Heard stations page, read again when a station is new or heard again. No map and no distances: the radio has no position.
- Radio Settings no longer greys the firmware's list of them (MENU 0 5 1).
- To build it, make `../ferrite` again (`node tools/setup-ferrite.mjs`): the patch has a fifth commit.

## 0.2.0 (public beta, 2026-12-24)

- **APRS messages**, with firmware v0.84: read, delete and mark as read what the radio has kept. Sending needs a firmware build that transmits; the receive-only one refuses, and the page says so.
- Radio Settings shows the RT-880's APRS rows, and says why the others are grey. There is no list of stations heard yet: the firmware doesn't keep one.

## 0.1.0 (public beta, December 2026)

The first version made for others. It comes from a private one for a single radio, which came from Ferrite Console 0.9.18; the private history isn't published.

- For the Radtel RT-880 without GPS running rt880-ui, and no other radio.
- Its own name, icon and identifier: it installs beside Ferrite Console and never updates itself.
- The fonts' place in the radio's memory is looked at before it is written, and left alone when somebody else's data is there.
- A first install or Recover waits for a tick that the radio is an RT-880 without GPS.

All the differences: [docs/PRIVATE-AND-PUBLIC.md](docs/PRIVATE-AND-PUBLIC.md). What was tried on a radio, and what wasn't: [docs/RT880.md](docs/RT880.md#firmware).
