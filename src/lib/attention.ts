// When the owner must act on the radio (the power key, EXIT + BAND at power-on) and may be looking elsewhere: a short
// beep from the computer (Web Audio, a tone made here, no files) and the tab's title flashing until it is done.
// Browsers start audio only after a gesture on the page: the first click or key press unlocks it.

let ctx: AudioContext | null = null;
let armed = false;

/** Listens once for the page's first gesture, which unlocks audio. */
export function armAudio() {
  if (armed || typeof window === "undefined") return;
  armed = true;
  const unlock = () => {
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx ??= new AC();
      void ctx.resume();
    } catch {
      /* no audio here */
    }
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
}

/** Two short tones; nothing when audio isn't unlocked yet. */
export function beep() {
  if (!ctx || ctx.state !== "running") return;
  try {
    const t0 = ctx.currentTime;
    for (const [at, hz] of [
      [0, 880],
      [0.22, 1175],
    ] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(0.25, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + at + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at);
      o.stop(t0 + at + 0.2);
    }
  } catch {
    /* no audio here */
  }
}

let flashing: ReturnType<typeof setInterval> | null = null;
let title = "";

/** The tab's title flashes `text` until stopped. */
export function flashTitle(text: string) {
  if (typeof document === "undefined") return;
  stopTitle();
  title = document.title;
  let on = false;
  const tick = () => {
    on = !on;
    document.title = on ? `⚠ ${text}` : title;
  };
  tick();
  flashing = setInterval(tick, 1000);
}

export function stopTitle() {
  if (!flashing) return;
  clearInterval(flashing);
  flashing = null;
  document.title = title;
}
