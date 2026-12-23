// UPD-25, UPD-26 (ferrite decision 394): newer Ferrite releases from the internet. RT880 Console's builds have none of
// this (edition.ts, OTHER_RADIOS off: vite.config.js leaves this file out): Ferrite's feed is Ferrite's, and this app
// asks nobody for updates. It stays for Ferrite's own end-to-end tests; the desktop app's updater is gone.
import { olderThan } from "./version";
import { isFeed, type Feed } from "./feed";
import { CONSOLE_VERSION } from "./codeplug.svelte";
import { OTHER_RADIOS } from "./edition";

// VITE_NO_FEED=1 (a test server: a branch's Console older than the released one, which would otherwise ask to be
// updated first, UPD-30) leaves the feed out.
export const UPDATES_ON = OTHER_RADIOS && import.meta.env.VITE_NO_FEED !== "1";

/** UPD-25: the feed naming the latest Ferrite (and Console), served with CORS so the web build can read it too. */
export const FEED = "https://ferritefw.dev/releases/latest.json";
/** Where Ferrite Console's releases are. */
export const CONSOLE_DOWNLOADS = "https://github.com/FerriteFW/console/releases/latest";

export type { Feed } from "./feed";

let fetched: Promise<Feed | null> | null = null;

/** The feed, once a session; null when updates are off, offline, or the feed isn't one. */
export function feed(): Promise<Feed | null> {
  if (!UPDATES_ON) return Promise.resolve(null);
  fetched ??= (async () => {
    try {
      const r = await fetch(FEED, { cache: "no-cache" });
      if (!r.ok) return null;
      const j: unknown = await r.json();
      return isFeed(j) ? j : null;
    } catch {
      return null;
    }
  })();
  return fetched;
}

/** UPD-26: whether the feed names a newer Console. */
class AppUpdate {
  /** The newer Console's version, or "" (none, or updates off). */
  version = $state("");
  #checked = false;

  async check() {
    if (!UPDATES_ON || this.#checked) return;
    this.#checked = true;
    const f = await feed();
    if (f && olderThan(CONSOLE_VERSION, f.console.version)) this.version = f.console.version;
  }
}

export const appUpdate = new AppUpdate();
