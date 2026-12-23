// console#224: when Live View streams the radio's screen. Over Bluetooth the link carries about 1.6 KB/s at best, and
// Live View's screen updates filled it as soon as Console connected, before anything was asked for: near the edge of
// range the module's buffer overflowed and replies went missing. So over Bluetooth Live View starts paused (a Start
// button), and streams only while its page is open; the cable is unchanged (live from the start, whatever page).

/** Whether Live View starts updating on a new connection of this kind (not a reconnect, which keeps the choice). */
export function liveAtConnect(kind: string | null): boolean {
  return kind !== "bluetooth";
}

/** Whether Live View may stream now: on, and over Bluetooth only while its page is open. */
export function liveStreams(kind: string | null, live: boolean, pageOpen: boolean): boolean {
  return live && (kind !== "bluetooth" || pageOpen);
}
