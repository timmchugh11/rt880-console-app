// The Event Log's state: the radio's event log (LOG_READ, LINK-42) read whole, newest first, each record dated
// from its age at the read (the radio's clock may have no date; a time it doesn't know stays unknown, INBOX-6.1);
// then, from a radio that has them (HELLO caps 128), each new event as it is logged (SUBSCRIBE's mask 8, LINK-57)
// while the Event Log, Decoders › Pager or the Live View's panel is open. Filters and the CSV are the page's and the core's.
// A long page (DEC-4.5) is several records: `shown` has it as one row with its whole text, its parts dropped.
import { atOf } from "./aprs.svelte";
import { logCsv, logJoined, logReadPayload, P, parseLogPage, type AprsEvent, type LogRecord } from "./core";
import { download, stamp } from "./channels.svelte";
import { RadioError } from "./link";
import { radio } from "./radio.svelte";

export type LogRow = LogRecord & { at: number | null };

/** How often a radio without events is asked for its newest record. */
const LOOK_MS = 5000;

class Activity {
  rows = $state<LogRow[]>([]);
  /** The rows as pages show them (DEC-4.5): each long page one row with its whole text; its parts, or parts whose
   *  first record is gone, not at all. Records from firmware without long pages come through as they are. */
  shown = $derived.by(() => joinRows(this.rows));
  held = $state(0);
  busy = $state("");
  error = $state("");
  readAt = $state(0);
  /** Events that arrived live since the read (LINK-57). */
  live = $state(0);
  private forLink: unknown = null;
  private users = 0;
  private release: (() => void) | null = null;
  /** The log's next number as last read (what `look` compares). */
  private next = 0;

  /** The radio sends its new events as they happen (LINK-57). */
  get canLive() {
    return !!radio.connectedLink;
  }

  /** A page wants new events as they happen (the Event Log, Decoders › Pager, the Live View's panel): subscribed while any does. */
  use(): () => void {
    if (this.users++ === 0) {
      const stopWant = radio.want("log", 8);
      const stopEvents = radio.onEvents((ev, gap) => this.onEvent(ev, gap));
      const looking = setInterval(() => void this.look(), LOOK_MS);
      this.release = () => {
        stopWant();
        stopEvents();
        clearInterval(looking);
      };
    }
    return () => {
      if (--this.users === 0) {
        this.release?.();
        this.release = null;
      }
    };
  }

  /** A radio that sends no events (its firmware has no SUBSCRIBE) is asked for its newest record now and
   *  then, once its log has been read; a new one has the log read again. */
  async look() {
    const link = radio.connectedLink;
    if (!link || radio.has("events") || this.forLink !== link || !this.readAt || this.busy) return;
    try {
      const p = parseLogPage(await link.ok(P.msg.LOG_READ, logReadPayload(0xffffffff, 1)));
      if (p && p.next !== this.next && !this.busy && radio.connectedLink === link) await this.refresh();
    } catch {
      // the next look asks again
    }
  }

  private onEvent(ev: AprsEvent | null, gap: boolean) {
    // Events lost on the way: the log read again (the radio's count tells what is missing).
    if (gap) {
      if (this.readAt && !this.busy) void this.refresh();
      return;
    }
    if (ev?.kind !== "log") return;
    const r = ev.record;
    if (this.rows.some((x) => x.seq === r.seq)) return;
    // LINK-57: events the log dropped before they could be sent are skipped; read the gap.
    const newest = this.rows[0]?.seq;
    if (this.readAt && newest !== undefined && r.seq > newest + 1 && !this.busy) {
      void this.refresh();
      return;
    }
    this.rows = [{ ...r, at: atOf(r.ago_s, Date.now()) }, ...this.rows];
    this.held++;
    if (!r.part) this.live++; // DEC-4.5: a long page's part is no new event of its own
  }

  ensure() {
    const link = radio.connectedLink;
    if (link && this.forLink !== link && !this.busy) void this.refresh();
  }

  async refresh() {
    const link = radio.connectedLink;
    if (!link) return;
    this.forLink = link;
    this.error = "";
    this.busy = "Reading the event log";
    try {
      const now = Date.now();
      const p = await link.log((n) => (this.busy = `Reading the event log: ${n}`));
      this.rows = p.records.map((r) => ({ ...r, at: atOf(r.ago_s, now) }));
      this.held = p.held;
      this.next = p.next;
      this.readAt = now;
      this.live = 0;
    } catch (e) {
      this.error = e instanceof RadioError && e.status === 2 ? "This radio's firmware has no event log over the link yet (LINK-42): update it." : (e as Error).message;
      this.forLink = null;
    } finally {
      this.busy = "";
    }
  }

  /** The rows shown (`rows`, filtered) as a CSV download, dated in local time; `what` ends its name ("pages" from
   *  Decoders › Pager). */
  csv(rows: LogRow[], what = "event-log") {
    const times = rows.map((r) => (r.at === null ? "" : new Date(r.at).toLocaleString())); // INBOX-6.1: unknown left blank
    const strip = rows.map(({ at: _at, ...r }) => r);
    const who = (radio.info?.callsign || "radio").replace(/[^A-Za-z0-9-]/g, "");
    void download(`rt880-${who}-${stamp()}-${what}.csv`, logCsv(strip, times), "text/csv").catch((e) => console.error(`${what} CSV:`, e));
  }
}

/** DEC-4.5: the rows with each long page joined into its first record and the parts dropped (the core's join). */
export function joinRows(rows: LogRow[]): LogRow[] {
  if (!rows.some((r) => r.long || r.part)) return rows;
  const texts = logJoined(rows.map(({ at: _at, ...r }) => r));
  return rows.flatMap((r, i) => (texts[i] === null ? [] : [texts[i] === r.text ? r : { ...r, text: texts[i] }]));
}

export const activity = new Activity();
