// The radios Console works with, as the owner picks one (step one, before anything for it: the welcome, Install,
// Update and Back to stock while nothing is connected; a connected radio's HELLO says which, and skips the pick).
// Data only, beside FLAVOURS (flavours.ts): a radio's name, its line, the ways to connect it, and whether it is
// locked. Its picture is RadioGrid.svelte's, by slug (src/assets/radios/, scripts/radio-pictures.mjs).
// A release build (RM08_BUILD off) shows the RM-08 locked with only its coming-soon line (comingsoon.ts).
import { RM08_BUILD } from "./rm08build.ts";
import { RM08_SOON_LINE } from "./comingsoon.ts";
import { atLeast } from "./version.ts";
import { OTHER_RADIOS } from "./edition.ts";

/** A way to reach a radio (the welcome's step two): a transport, or the RM-08 through a Ferrite Touch panel. */
export type RadioWay = "cable" | "bluetooth" | "usb" | "touch";

export type RadioCard = {
  /** The model's slug (core/src/model.rs). */
  slug: string;
  name: string;
  /** One line under its name. */
  about: string;
  /** Not yet: the line it shows instead, and it can't be picked (""). */
  soon: string;
  /** The ways to connect it, in order. */
  ways: RadioWay[];
};

const RT950_CARD: RadioCard = { slug: "rt950", name: "RT-950 Pro", about: "The handheld, and radios built on the same hardware.", soon: "", ways: ["cable", "bluetooth"] };
/** The RM-08 in its tester build (RM08_BUILD): kept out of a release build's bundle (check-release.mjs). */
export const RM08_CARD: RadioCard = { slug: "rm08", name: "RM-08", about: "The mobile radio, over USB-C, Bluetooth or your network.", soon: "", ways: ["usb", "bluetooth", "touch"] };
/** The RM-08 in a release build: locked, its coming-soon line and nothing else. */
export const rm08Locked = (soon: string): RadioCard => ({ slug: "rm08", name: "RM-08", about: "", soon, ways: [] });

/** The RT-880: the one radio of RT880 Console (edition.ts). */
const RT880_CARD: RadioCard = { slug: "rt880", name: "RT-880", about: "Without GPS (not the RT-880G), running rt880-ui, over the programming cable.", soon: "", ways: ["cable"] };

/** The radios, in the order the pick shows them. */
export const RADIOS: RadioCard[] = OTHER_RADIOS ? [RT950_CARD, RM08_BUILD ? RM08_CARD : rm08Locked(RM08_SOON_LINE), RT880_CARD] : [RT880_CARD];

/** The Firmware section's tabs a radio has. The RT-880 installs, recovers and goes back on Update alone. */
export const hasFirmwareTab = (slug: string, tab: string): boolean => slug !== "rt880" || tab === "firmware";

/** What Console reads and writes beside the channels, zones and settings every radio has. */
export type RadioPart = "positions" | "presets" | "aprs" | "quick" | "waypoints" | "dtmf" | "pager" | "hidden channels" | "channel extras" | "slot groups" | "slot bands" | "slot letters" | "events" | "messages" | "heard" | "contacts" | "satellites";
/** The parts the RT-880's firmware has no records for (rt880-ui's app/src/link.rs: a read is a bad
 *  argument or empty, a write refused), and the zones and channel numbers it holds (its store.rs, ZONE_CAP and CH_CAP). Every other
 *  radio has them all and Ferrite's limits. A part that firmware gains comes off this list. "channel extras": a
 *  channel's APRS mark and its own step; "hidden channels" its Hidden mark, which it has. "slot groups": TUNE's zone moves; "slot bands": its band
 *  moves, on a VFO. "slot letters": SLOT making a slot the active one. "events": SUBSCRIBE. "waypoints":
 *  only a radio with a GPS receiver (the RT-880G) keeps them, and only the radio can say (radio.svelte.ts, `gps`). "aprs" is the APRS record (MENU 0 5's settings), "contacts" the
 *  address book, "quick" the quick messages, "messages" the APRS messages, "heard" the stations heard and "satellites" their records (MENU 0 3 6), which it has. */
const RT880_LACKS: readonly RadioPart[] = ["slot bands"];
/** The RT-880 firmware's own version from its name ("rt880-ui v0.65.0"), "" for any other. */
export const rt880Version = (firmware: string): string => /^rt880-ui v(\d+\.\d+\.\d+)/.exec(firmware)?.[1] ?? "";
/** What a version has: the published v0.92 is v0.88 with two faults put right, without v0.90's functions (they came to the public with v0.96). */
const asOf = (version: string): string => (version === "0.92.0" ? "0.88.0" : version);
/** Whether this firmware has what came with `since`; a firmware of an unknown version (none connected) has it all. */
const rt880Since = (firmware: string, since?: string): boolean => !since || !rt880Version(firmware) || atLeast(asOf(rt880Version(firmware)), since);
/** The first firmware that has a part it once lacked. */
const RT880_SINCE: { [P in RadioPart]?: string } = { dtmf: "0.66.0", "slot letters": "0.70.0", messages: "0.84.0", heard: "0.88.0", "slot groups": "0.90.0", events: "0.90.0", satellites: "0.90.0", aprs: "0.90.0", contacts: "0.90.0", quick: "0.90.0", waypoints: "0.90.0", positions: "0.90.0", presets: "0.90.0", "hidden channels": "0.90.0", "channel extras": "0.90.0", pager: "0.90.0" };
const RT880_ZONES = 24;
const RT880_CHANNELS = 1000;
const RT880_CONTACTS = 24;
const RT880_WAYPOINTS = 63;
export const hasPart = (slug: string, part: RadioPart, firmware = ""): boolean =>
  slug !== "rt880" || (!RT880_LACKS.includes(part) && rt880Since(firmware, RT880_SINCE[part]));
export const zoneLimit = (slug: string, ferrite: number): number => (slug === "rt880" ? RT880_ZONES : ferrite);
export const channelLimit = (slug: string, ferrite: number): number => (slug === "rt880" ? RT880_CHANNELS : ferrite);
export const waypointLimit = (slug: string, ferrite: number): number => (slug === "rt880" ? RT880_WAYPOINTS : ferrite);
export const contactLimit = (slug: string, ferrite: number): number => (slug === "rt880" ? RT880_CONTACTS : ferrite);

/** Console's sections and pages with nothing in them for the RT-880: its firmware has none of these. */
export const RT880_NO_SECTION: readonly string[] = [
  ...["sstv", "terminal", "videos"],
];

export const radioCard = (slug: string): RadioCard | undefined => RADIOS.find((r) => r.slug === slug);