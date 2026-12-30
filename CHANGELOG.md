# Changelog

## 0.5.0 (beta, 2026-12-30)

For firmware v0.109; it still installs v0.96 and works with it.

- **Installs firmware v0.109,** which keeps its fonts and screens in another place of the radio's flash memory. **Older versions of this app refuse that file,** before they change anything.
- **The stock firmware's voice prompts are in that place.** rt880-ui doesn't use them, but the stock firmware has no voice without them. The app has you save a copy before it writes over them: before the install if rt880-ui is on the radio already, after it if the radio had another firmware. **Keep that file.**
- **Put a saved copy back…** on the Firmware page writes such a copy back, before you return to the stock firmware. It takes the copies of other data that 0.4.x saved too, where the firmware that runs can write.
- **Boot picture** (Radio Settings › Boot picture, firmware v0.109): your own picture when the radio switches on. Pick a PNG or JPEG, crop it, write it, read it back or remove it. Then set Boot screen (MENU 0 7 3 3) to Picture.
- **Ferrite Console 0.9.20:** long channel lists open and edit quickly. The menu numbers are v0.109's: scan's Advanced is 0 1 7 and Airband 8.33 is 0 7 3 5 (on v0.96 0 1 6 and 0 7 3 4).
- **Closing the Windows program during an install** asks first. 0.4.1 and 0.4.2 said so, but didn't.
- **Channels opened as the first page** no longer stays blank.
- To build it, make `../ferrite` again (`node tools/setup-ferrite.mjs`): it is Ferrite 0.9.20 now.

What was tried on a radio, and what wasn't: [docs/RT880.md](docs/RT880.md#firmware).

## 0.4.2 (beta, 2026-12-26)

A safety fix. For firmware v0.96, as 0.4.0 and 0.4.1; the radio's firmware doesn't change.

- **Another firmware (Radtel's, say) goes only into a radio switched on with PTT held,** under **First install and Recover**. 0.4.1 and older also sent it from a connected radio. That leaves PTT reading as pressed until the radio is
  switched off: rt880-ui puts it right when it starts, another firmware doesn't, and may transmit. If you went back that way, switch the radio off and on at once. Installing rt880-ui itself was never affected.
- **The question about data that is already on the radio** was shown twice in 0.4.1. It is there once again.
- **Going back to Radtel's firmware works:** V1.16 was put back on one radio with rt880-ui's command-line tool, and rt880-ui went back over it. The Firmware page says so.

## 0.4.1 (beta, 2026-12-26)

Fixes, most of them Ferrite Console's own. For firmware v0.96, as 0.4.0; the radio's firmware doesn't change.

- **Writing channels no longer undoes what changed on the radio since the read.** What changed there and not here stays, and the list of changes says so. What changed in both places is asked about: keep the radio's, or write yours. After a reconnect the app can't tell whether it is the same radio (the RT-880's firmware doesn't say which one it is), so it asks that too before it writes over anything.
- **Back up everything** has the satellites too, and says what it couldn't read instead of stopping.
- **Writing satellites** leaves those on the radio that this app doesn't know, until you untick them. 0.4.0 replaced the whole list.
- **CHIRP CSV:** the Power column has watts, which CHIRP reads. They only stand for Low, Mid and High: nobody measured them on this radio.
- **Unwritten settings** are kept when you close the app and offered again, as channels already were.
- **Closing the app during an install** asks first.

What was tried, and how: [docs/RT880.md](docs/RT880.md#firmware).

## 0.4.0 (beta, 2026-12-26)

For firmware v0.96; with an older one what it lacks isn't shown.

- **Installs firmware v0.96.** It keeps most of its screens' code on the radio's flash memory, in the same file: they go in after the fonts, checked by the radio. **Older versions of this app refuse that file,** before they change anything. An install that stopped before the fonts or screens is finished with **Write what is missing**. If the radio already has other data in their place, the page says so, and replaces it only once a copy is saved and you press the button.
- **APRS:** settings, contacts, quick messages, and waypoints for a radio with a GPS receiver. No map: this app has no map server.
- **Decoders:** the pages the radio read, and names for capcodes.
- **Satellites:** what the radio holds, and writing yours to it. The app asks no server, so it has no list: you paste a satellite's orbit elements (a TLE), and fresh ones when they get old. Where the computer is, for the passes, is asked only when you press the button.
- Channel positions, hidden channels, a channel's own step and APRS mark, and the 16 range presets are read and written, and are in a full backup.
- Messages, stations and events are shown as they happen, not asked for every few seconds.
- The core is built from a newer Ferrite (its main branch after 0.9.18). To build it, make `../ferrite` again: `node tools/setup-ferrite.mjs`.

Tried on one radio: it installed the firmware, screens and all, and its pages read the radio. When it came out, everything it writes had been tried only with the simulated radio and the firmware's simulator; writing channels was tried on that radio later the same day.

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
