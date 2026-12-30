# Private and public

This app was made on a private branch (`v1`) for one person's own radio. This is what differs in the public one, and why. In a checkout with both, `git diff v1..public-beta` is the full record. The private history isn't published; Ferrite Console's own is at https://github.com/FerriteFW/console.

## Name and identity

| | Private | Public | Why |
| --- | --- | --- | --- |
| Name | Ferrite Console | RT880 Console | Ferrite's TRADEMARKS.md: a changed build takes another name |
| Logo, icons, wordmark | Ferrite's, from `../ferrite` | `src/assets/brand/rt880-console.svg`, drawn for it | the same |
| Desktop identifier | `dev.ferritefw.console` | `io.github.timmchugh11.rt880console` | so it installs beside Ferrite Console: settings, webview data and installer entries apart |
| Program | `ferrite-console-app` | `rt880-console` | the same |
| `.ferrite` files | opened by a double click | read and saved as before, no file association | Ferrite Console owns it |
| Browser storage | `ferrite-console-...` | `rt880-console-...` | a page on the same address keeps its own |
| Version | Ferrite Console's 0.9.20 | its own, 0.5.0; About says what it is from | its releases aren't Ferrite's |

The formats inside saved files (`ferrite-codeplug`, `ferrite-console-channels` and so on) are unchanged, so files go both ways. **Moving from the private app:** unwritten edits, the kept radio and the page's own settings stay under the old names. Write or save them there first.

## Taken out or off

- **Updates:** the desktop updater, its key, its permission and its addresses; Ferrite's release feed; any bundled Ferrite firmware. The release pages, the app's and the firmware's, are links to click.
- **Other radios:** a build offers the RT-880 alone, and leaves out the RT-950 Pro's and the RM-08's cores and pages (install wizard, back to stock, flavours, videos, SSTV, terminal, Bluetooth, USB). Ferrite's code for them is still in the repository, where taking it out would have been a rewrite, and its tests still run.
- **Online data:** Near me, its map, APRS's map, the satellites' list and map, and channel sets by region need a server; none is set. Satellites are pasted in instead. [DATA-SERVICES.md](DATA-SERVICES.md).
- **Where the computer is:** Ferrite Console's Satellites page asks for it as it opens; here it is asked only on a button.
- **Ferrite's project files:** the contributor agreement, the stewards' file, its AI notes, its release tools and recipes, its Discord, donation and shop links.

## Changed for safety

- A radio that says it is another model is refused at HELLO with the name of the right app, and nothing is written to it.
- An image with rt880-ui's mark but no trailer is always refused (before: allowed for versions up to v0.45), and so is one with another radio's tag.
- The published firmware v0.92 is v0.88 with two faults put right: nothing of the private v0.90's is asked of it.
- A first install or Recover needs a tick that the radio is an RT-880 without GPS, and the page says what going back to stock takes, and what of it was tried.
- The stock firmware's voice prompts, where firmware v0.109 puts its fonts and screens, are written over only once a copy of them is saved (the private one overwrote them after saying so), and that copy can be put back.

## Added

`src/lib/edition.ts`, `tools/setup-ferrite.mjs`, `scripts/check-release.mjs` in its present form, `scripts/remap.mjs` and `scripts/tauri.mjs` (no builder's folders in the desktop program), build modes that work on Windows (`.env.*`), `.gitattributes` (LF everywhere: eight tests failed on Windows without it), and these documents.

## Reworded

Comments and documents that named the maintainer, his radio, his computers or his plans; the patch's author line.
