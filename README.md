# RT880 Console

An unofficial companion app for the **Radtel RT-880** running [rt880-ui](https://github.com/timmchugh11/rt880-firmware): the radio's screen and keys on the computer, its channels, zones and settings, and its firmware. So far it has only been used with the standard model, without GPS. Its GPS parts, for the RT-880G, are built in, but no RT-880G has been connected yet.

Built from [Ferrite](https://ferritefw.dev) by Alex Harvey: this is Ferrite Console 0.9.20, changed for one radio. **Unofficial: not supported by the Ferrite project.** Please don't take its bugs there. For Ferrite's own radios use Ferrite Console.

> **Experimental.** A community beta, tried on one RT-880 ([what was, and what wasn't](docs/RT880.md#firmware)). Nothing here is approved or tested for compliance, and you are responsible for what your radio transmits. Installing firmware can leave a radio without a working one: read its [recovery page](https://github.com/timmchugh11/rt880-firmware/blob/main/docs/RECOVERY.md) first.

![Live View: the radio's front and screen, with what each slot is on](docs/screens/live-view.png)

![Channels & Zones: the channel table](docs/screens/channels.png)

Both were taken with the firmware's simulator and its example channels, not a radio.

## Which radio

| Radio | |
| --- | --- |
| Radtel RT-880 without GPS, with rt880-ui on it | supported; one was tried |
| Radtel RT-880G (with GPS) | GPS parts built in but untested: don't install the firmware on one yet |
| Other RT-880 boards or bootloaders | not supported: don't install anything |
| Any other model, Ferrite's own radios too | not supported: the app says so and writes nothing |

Nothing in the RT-880's bootloader says which RT-880 it is, so the app can't tell. It asks you before a first install.

## What it does

- **Live view:** the radio's screen and keys. Listen to and record what the radio hears.
- **Channels and zones:** read, edit, write, with a backup and a list of changes first. CHIRP CSV in and out.
- **Settings:** the radio's own menu, by number and name.
- **Firmware:** update a radio that runs rt880-ui, first install, and recover. The app has no firmware in it: get the file from [its releases](https://github.com/timmchugh11/rt880-firmware/releases).
- **APRS messages** (firmware v0.84 on): read and delete those the radio has kept. Writing one needs the firmware build that transmits; the released one receives only.
- **APRS stations heard** (v0.88 on): who, how long ago, how often, by which path, and what they said.
- **With firmware v0.96** (this app from 0.4.0): APRS settings, contacts and quick messages; the pager's messages and names; satellites, from orbit elements you paste in; channel positions and range presets. [Read from a radio; writing these was tried only with the simulated one](docs/RT880.md).
- **With firmware v0.109** (this app from 0.5.0): your own picture on the radio's screen when it switches on.
- **The stock firmware's voice prompts:** firmware v0.109 goes over some of them. The app has you save a copy first, and can put it back if you return to the stock firmware. [Not tried on a radio yet](docs/RT880.md#firmware).
- **Files:** one `.ferrite` file holds channels, zones and settings, in the same format as Ferrite Console's.

It never keys the radio, with one exception: a message you send from the Messages page goes out by the radio's own APRS rules, if its firmware can transmit and APRS mode is on. It never writes its calibration or bootloader. It asks no server for anything: no updates, no maps, no statistics. [docs/DATA-SERVICES.md](docs/DATA-SERVICES.md) has what could be turned on in a build of your own.

## Run it

**Windows:** the installer from [the releases](https://github.com/timmchugh11/rt880-console-app/releases). It isn't signed, so Windows warns that it doesn't know the publisher; `SHA256SUMS.txt` there has its checksum. **Linux and macOS:** build it (below); neither was tried.

**In a browser:** Chrome, Edge or Firefox on a desktop (Web Serial), from a build of your own on `https` or `localhost`. No page is hosted.

Connect the radio with its programming cable and press **Connect with cable**. On Linux your user needs to be in the `dialout` group.

Without a radio: `npm run build:demo && npm run preview:demo`, then open the address it prints with `?demo` on the end.

## Build it

Git, Node 22.18 or later, Rust through [rustup](https://rustup.rs), and `cargo install wasm-bindgen-cli --version 0.2.129 --locked`.

```sh
git clone https://github.com/timmchugh11/rt880-console-app && cd rt880-console-app
node tools/setup-ferrite.mjs    # Ferrite, at one commit, with the RT-880's patch, into ../ferrite
npm ci
npm run build                   # the browser app, in dist/
npm run tauri build             # the desktop app for this system, in target/release/
```

Tests and the code's layout: [DEVELOPING.md](DEVELOPING.md).

## Where it comes from

| | |
| --- | --- |
| The app, its editors, layouts, themes and link code | Ferrite Console 0.9.20 and Ferrite 0.9.20, by Alex Harvey |
| The RT-880's parts: its model, firmware page and drawing | this project ([docs/RT880.md](docs/RT880.md)) |
| How the RT-880's bootloader talks | [fagci's rt880-fw](https://github.com/fagci/rt880-fw) |
| The built-in channel sets | made by hand for NeonPlug, Ferrite Console's forerunner ([tools/library/README.md](tools/library/README.md)) |
| The magnetic model | World Magnetic Model 2025, NOAA and BGS, public domain |
| Other people's software | [public/THIRD-PARTY-LICENSES.md](public/THIRD-PARTY-LICENSES.md) |

What was changed and why: [docs/PRIVATE-AND-PUBLIC.md](docs/PRIVATE-AND-PUBLIC.md) and [NOTICE.md](NOTICE.md).

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE.md): free for any noncommercial use, not for sale.

Required Notice: Copyright 2026 Alex Harvey (https://ferritefw.dev)

"Ferrite", "Ferrite Console" and the Ferrite logo are FerriteFW's. "Radtel" is its owner's. Neither has anything to do with this app.
