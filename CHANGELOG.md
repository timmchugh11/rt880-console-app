# Changelog

## 0.4.0 (beta, 2026-12-26)

For firmware v0.96; with an older one what it lacks isn't shown.

- **Installs firmware v0.96.** It keeps most of its screens' code on the radio's flash memory, in the same file: they go in after the fonts, checked by the radio. **Older versions of this app refuse that file,** before they change anything. An install that stopped before the fonts or screens is finished with **Write what is missing**. If the radio already has other data in their place, the page says so, and replaces it only once a copy is saved and you press the button.
- **APRS:** settings, contacts, quick messages, and waypoints for a radio with a GPS receiver. No map: this app has no map server.
- **Decoders:** the pages the radio read, and names for capcodes.
- **Satellites:** what the radio holds, and writing yours to it. The app asks no server, so it has no list: you paste a satellite's orbit elements (a TLE), and fresh ones when they get old. Where the computer is, for the passes, is asked only when you press the button.
- Channel positions, hidden channels, a channel's own step and APRS mark, and the 16 range presets are read and written, and are in a full backup.
- Messages, stations and events are shown as they happen, not asked for every few seconds.
- The core is built from a newer Ferrite (its main branch after 0.9.18). To build it, make `../ferrite` again: `node tools/setup-ferrite.mjs`.

Tried on one radio: it installed the firmware, screens and all, and its pages read the radio. Everything it writes was tried only with the simulated radio and the firmware's simulator.

## 0.3.0 (the source alone, 2026-12-24)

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
