# Developing RT880 Console

To use it: [README.md](README.md).

It is Ferrite Console: Svelte 5 (Vite) over a Rust core compiled to WebAssembly, in a Tauri 2 desktop shell. The core reuses Ferrite's own crates by path, so the app checks edits and speaks the link protocol exactly as the radio does. What is the RT-880's: [docs/RT880.md](docs/RT880.md).

## Set up

| Need | Which |
| --- | --- |
| Node | 22.18 or later (`.node-version`: what it is built with) |
| Rust | through rustup; `rust-toolchain.toml` picks the version and adds wasm32 |
| wasm-bindgen | 0.2.129 exactly: `cargo install wasm-bindgen-cli --version 0.2.129 --locked`, or its release's binary on the PATH |
| Ferrite | v0.9.20 (commit a6859551) with the RT-880's patch, in `../ferrite`: `node tools/setup-ferrite.mjs` |
| Python 3 | only for `tools/thirdparty.py` |
| A linker for this computer, for the tests and the desktop app | Linux: `gcc`; macOS: Xcode's command line tools; Windows: the row below, or MSYS2 with Rust's GNU host |
| The desktop app | [Tauri's own list](https://v2.tauri.app/start/prerequisites/) for your system. Windows: Visual Studio's Build Tools with "Desktop development with C++" and Rust's `x86_64-pc-windows-msvc` host |

```sh
node tools/setup-ferrite.mjs
npm ci
```

## Build

```sh
npm run dev            # http://localhost:1420, with the demo radio
npm run build          # the browser app: dist/
npm run build:single   # the same as one HTML file: dist-single/
npm run build:demo     # with the demo radio, not for release: dist-demo/ (npm run preview:demo, then ?demo)
npm run tauri build    # the desktop app and its installers: target/release/
npm run tauri build -- --no-bundle   # the program alone
```

- Each first builds the RT-880's core (`npm run wasm`) and cuts the fonts, and all but the demo end with `scripts/check-release.mjs`: no Ferrite logo or firmware, no other radio, no address to ask.
- `dist/` is for the root of a host. Under a path (GitHub Pages, say), or opened from disk, use `dist-single/index.html`.
- Addresses of your own (a release page, a data or tile server): `.env.example`. All are empty by default. [docs/DATA-SERVICES.md](docs/DATA-SERVICES.md).
- After a change of dependencies: `python tools/thirdparty.py` writes `public/THIRD-PARTY-LICENSES.md` again.
- The installers aren't signed, and there is no updater. Tauri's CLI downloads its installer tools (NSIS, WiX) the first time.
- Windows with Rust's GNU host instead: MSYS2's `mingw-w64-ucrt-x86_64-gcc` on the PATH. The program then needs the `WebView2Loader.dll` beside it; the installer has it. This is how the released installers were built and tried.
- The app's version is in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`. `core/` and `wasm/` keep Ferrite Console's.

## Test

```sh
npm test                 # all three cores, then the three below
npm run test:core        # the core's Rust tests
npm run test:rt880       # the parts of them that differ with the RT-880's crates
npm run test:unit        # the Node unit tests (they need npm run wasm:all once)
```

The desktop shell has its own (`cargo test -p rt880-console`). On Windows that test program stops at once with STATUS_ENTRYPOINT_NOT_FOUND unless it is given a manifest for Common Controls 6 (`mt.exe`), as Tauri gives the app's.

The unit tests load the RT-950 Pro's and the RM-08's cores too: Ferrite's own tests are kept, so that a change here can't break what they cover. Outside Vite, and with `VITE_OTHER_RADIOS=1`, the app is Ferrite Console's again with all its radios. That is for tests only.

`npm run e2e` is Ferrite's own end-to-end suite (Playwright, its simulator, the bridge in `tools/bridge.py`), for its radios, not the RT-880; about ten of its tests are known to fail here: those of the RM-08's install, because Ferrite's firmware isn't in this repository, two of the welcome, one that compares this app's version with Ferrite's, and two updates through a panel and over USB. It needs a current Chrome: in an older Chromium four of the dialogs' tests fail too. `tests/radio/` drives a real RT-950 Pro on Ferrite's bench: never run it with an RT-880 on the cable.

## Layout

| Path | What |
| --- | --- |
| `src/lib/edition.ts` | This app's name, version, radio and addresses |
| `core/` | The Rust core: link sessions, records, the write plan and its checks, CHIRP CSV; `rt880boot.rs`, the RT-880's firmware |
| `wasm/` | The core for the browser, into `src/core-wasm/` (`npm run wasm`) |
| `src/` | The UI: one Svelte file per page in `src/lib/pages/` |
| `src-tauri/` | The desktop shell: the native cable; the protocol stays in the page |
| `patches/` | What the RT-880 needs of Ferrite's crates |
| `public/data/` | The built-in channel sets ([tools/library/README.md](tools/library/README.md)) |
| `scripts/`, `tools/` | The builds' own scripts; the bridge and the made-up radios of Ferrite's tests |
| `docs/DECISIONS.md` | Ferrite Console's design decisions, as they were at 0.9.20 |

Ferrite's code for its other radios is still here, untouched where it could be, and out of the build: `vite.config.js`, `oneRadio`. Numbers like LINK-24 or "decision 385" in comments are Ferrite's own, from its manual and decision log.
