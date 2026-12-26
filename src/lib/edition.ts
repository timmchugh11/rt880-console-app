// What this app is, in one place: its name, version, support text and addresses, and which radios it is for.
// RT880 Console is an independent, unofficial app for one radio, made from Ferrite Console by Alex Harvey
// (NOTICE.md). Text and constants only.
declare const __CONSOLE_VERSION__: string;
declare const __OTHER_RADIOS__: boolean;
declare const __RELEASES_URL__: string;
declare const __SUPPORT_URL__: string;
declare const __DATA_URL__: string;
declare const __TILES_URL__: string;

export const APP_NAME = "RT880 Console";
/** This app's own version (package.json), not Ferrite Console's. */
export const APP_VERSION: string = typeof __CONSOLE_VERSION__ === "string" ? __CONSOLE_VERSION__ : "dev";
/** What it was made from. */
export const BASED_ON = "Ferrite Console 0.9.18";
/** The one radio it is for, and the firmware on it. */
export const RADIO_NAME = "Radtel RT-880 without GPS";
export const FIRMWARE_NAME = "rt880-ui";
/** Where the firmware's files are: a link to click, never asked by the app. */
export const FIRMWARE_URL = "https://github.com/timmchugh11/rt880-firmware/releases";
export const TAGLINE = "Unofficial app for the Radtel RT-880 running rt880-ui";

export const FERRITE_URL = "https://ferritefw.dev";
export const CREDIT = "Built from Ferrite by Alex Harvey (https://ferritefw.dev). Unofficial: not supported by the Ferrite project.";
export const REQUIRED_NOTICE = "Required Notice: Copyright 2026 Alex Harvey (https://ferritefw.dev)";
export const LICENCE_URL = "https://polyformproject.org/licenses/noncommercial/1.0.0";

/** Beside a connected radio's firmware, when it says it is no official Ferrite release (SELF-5.1): rt880-ui always does. */
export const UNOFFICIAL_FIRMWARE = "This radio runs unofficial firmware, built from Ferrite and not supported by the Ferrite project.";

/** Where this app's releases are, and where to ask about it (vite.config.js; VITE_RELEASES_URL and VITE_SUPPORT_URL give a build
 *  others, https only). Links only: the app never asks either by itself. */
export const RELEASES_URL: string = typeof __RELEASES_URL__ === "string" ? __RELEASES_URL__ : "";
export const SUPPORT_URL: string = typeof __SUPPORT_URL__ === "string" ? __SUPPORT_URL__ : "";

/** Where Near me's data comes from (sitedata.ts) and a map's background (leaflet.ts): VITE_DATA_URL and VITE_TILES_URL at
 *  build time, "" by default: then neither is offered, and nothing is asked of any server (docs/DATA-SERVICES.md). */
export const DATA_URL: string = typeof __DATA_URL__ === "string" ? __DATA_URL__ : "";
export const TILES_URL: string = typeof __TILES_URL__ === "string" ? __TILES_URL__ : "";
export const HAS_DATA: boolean = DATA_URL !== "";

/** Ferrite's other radios (the RT-950 Pro, the RM-08): their code is still here, so it can be compared with and tested
 *  as Ferrite's, but no build offers them (vite.config.js leaves their pages and cores out). On only with
 *  VITE_OTHER_RADIOS=1, for Ferrite's own end-to-end tests; and outside Vite (node --test), so the unit tests keep it. */
export const OTHER_RADIOS: boolean = typeof __OTHER_RADIOS__ === "boolean" ? __OTHER_RADIOS__ : true;

/** Whether a map has a background to draw on: without one APRS has no map, and a position is only its text. */
export const HAS_MAP: boolean = OTHER_RADIOS || TILES_URL !== "";
/** Whether there is a satellite list to load. Without one, Satellites has those typed in from their own orbit elements, and writes
 *  them only when told to. */
export const HAS_SAT_LIST: boolean = OTHER_RADIOS || HAS_DATA;

/** A radio that says it is another model: nothing is read from it or written to it. */
export const onlyThisRadio = (model: number): string =>
  `This radio says it is ${{ 1: "an RT-950 Pro (or one built on its hardware)", 2: "an RM-08" }[model] ?? `another model (${model})`}. ${APP_NAME} is for the ${RADIO_NAME} alone: use Ferrite Console for it (${FERRITE_URL}). Nothing was written to the radio.`;
