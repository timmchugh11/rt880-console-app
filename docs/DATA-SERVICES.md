# Data and online services

RT880 Console asks no server for anything by itself, and as built here it can't: no address is in it to ask. `scripts/check-release.mjs` fails a build that has one. This page says what Ferrite Console asks, whose it is, on what terms, and what a builder may turn on. The terms were read on 2026-12-23.

## Services

| Service | What Ferrite Console uses it for | Terms | Here |
| --- | --- | --- | --- |
| **data.ferritefw.dev** (FerriteFW's server) | Add channels' **Near me**: repeaters, airports, licensed sites; channel sets by region; APRS and airline lists | None published for other apps. Its repository speaks of a proxy for Ferrite Console alone. It is theirs | Off. `VITE_DATA_URL` names a server with the same format: your own, or theirs if they agree |
| **OpenStreetMap's tiles** (tile.openstreetmap.org) | The background of Near me's map | [Tile usage policy](https://operations.osmfoundation.org/policies/tiles/): attribution on the map, a Referer or a User-Agent that names the app, tiles cached, no bulk download; may be withdrawn | Off: the map comes only with a data server. `VITE_TILES_URL` turns it on; the map then shows OpenStreetMap's attribution |
| **CelesTrak**, **SatNOGS** | Satellite orbits, through data.ferritefw.dev; never asked by the app itself | CelesTrak: no more than one download per update; SatNOGS: CC BY-SA 4.0 | Not used: the Satellites page has only what you paste into it, and warns when that gets old |
| **ferritefw.dev**, **github.com/FerriteFW** | Update feed, Ferrite releases, install videos, the desktop updater, a form for channel set corrections | Theirs | Taken out |
| **A release page** | | | A link to click: this project's, or `VITE_RELEASES_URL` |
| **Microsoft's WebView2** | Windows without WebView2 (Windows 11 has it): the installer downloads it, and the program offers to open its download page | Microsoft's | As it was |

**If you turn OpenStreetMap's tiles on:** the browser app sends the page's address as Referer, which the policy accepts. The desktop app's webview sends `tauri.localhost`, which names nobody: use another tile server there, or give it a User-Agent of its own first.

**What data.ferritefw.dev's data is under**, as its index said: Canada's TAFL (Open Government Licence - Canada 2.0), the FCC's ULS (US public domain), OurAirports (public domain), HearHam ("Free to use in applications, per HearHam.com; no formal data licence"; its own page could not be read), satellites (CC BY-SA 4.0, and CelesTrak's public data), airlines and channel sets (CC0 1.0).

**Your own radio and computer:** the browser's or the system's location is asked for only when you press "Use my location", and stays on your computer unless you write it to the radio yourself.

## Data in the app

| File | What | From | Licence |
| --- | --- | --- | --- |
| `public/data/fixed-channels.json` | 9 channel sets: FRS, GMRS, MURS, PMR446, amateur calling, BC repeaters, weather, marine, airband | Made by hand by Alex Harvey for NeonPlug; the airband from the FAA's and Transport Canada's manuals, named in each set | With Ferrite Console: PolyForm Noncommercial 1.0.0 |
| `core/src/wmm/WMM2025.COF`, `WMM2025_TestValues.txt` | World Magnetic Model 2025, valid to the end of 2029 | [NOAA NCEI and the British Geological Survey](https://www.ncei.noaa.gov/products/world-magnetic-model), 2024, doi:10.25921/aqfd-sd83 | US public domain |
| `src/assets/radios/rt880.svg` | The drawing of the radio, with rt880-ui's screen in it | This project | PolyForm Noncommercial 1.0.0 |
| Fonts | JetBrains Mono, one narrowed as "Ferrite Mono Tight", and Barlow Semi Condensed, from `../ferrite/fonts` | Their projects | SIL Open Font License 1.1 |

The channel sets are for reading as much as for use: what you may transmit on is your licence's and your country's to say.

Nothing was found in `public/` or `core/` without a known source.
