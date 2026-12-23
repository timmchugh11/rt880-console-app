<script lang="ts">
  // The RM-08 as Console draws it (its own look, not the radio's artwork): the landscape screen in the front panel,
  // the front keys beside it (MENU and EXIT on the left; the channel knob with its push, BAND and "—" on the right),
  // and the hand mic's keys below, the keys a driver uses most (Alex: the mic leads on the RM-08). PTT is drawn,
  // greyed: remote keys never transmit. The holds Ferrite gives the front keys (ferrite_core::keys) are under them.
  import type { Snippet } from "svelte";
  import { presser, turn } from "../press.svelte";

  let { screen, scale = 1.5, disabled = false, asleep = false }: { screen: Snippet; scale?: number; disabled?: boolean; asleep?: boolean } = $props();

  type K = { name: string; label: string; small?: string; cls?: string; aria?: string };
  // The front panel: Ferrite's names for them (core keys.rs NAMES_RM08), and the hold each does.
  const left: K[] = [
    { name: "FMENU", label: "MENU", small: "hold V/M", aria: "Front MENU" },
    { name: "FEXIT", label: "EXIT", small: "hold A/B", aria: "Front EXIT" },
  ];
  const right: K[] = [
    { name: "BAND", label: "BAND", small: "hold mode", aria: "BAND" },
    { name: "DASH", label: "—", small: "hold GPS", aria: "Dash key (—)" },
  ];
  // The hand mic: the RT-950's key names for the same keys (their codes are the same on both radios), and APRS.
  const micTop: K[] = [
    { name: "SIDE1", label: "P1", aria: "P1 (SIDE1)" },
    { name: "SIDE2", label: "P2", aria: "P2 (SIDE2)" },
    { name: "SLOT", label: "A/B", aria: "A/B" },
    { name: "VM", label: "V/M", aria: "V/M" },
    { name: "MENU", label: "MENU", aria: "Mic MENU" },
    { name: "BACK", label: "EXIT", aria: "Mic EXIT" },
    { name: "APRS", label: "APRS", aria: "APRS" },
  ];
  const digits: K[] = [
    { name: "1", label: "1" },
    { name: "2", label: "2", small: "ABC" },
    { name: "3", label: "3", small: "DEF" },
    { name: "4", label: "4", small: "GHI" },
    { name: "5", label: "5", small: "JKL" },
    { name: "6", label: "6", small: "MNO" },
    { name: "7", label: "7", small: "PQRS" },
    { name: "8", label: "8", small: "TUV" },
    { name: "9", label: "9", small: "WXYZ" },
    { name: "STAR", label: "*", aria: "Star" },
    { name: "0", label: "0" },
    { name: "HASH", label: "#", aria: "Hash" },
  ];

  function handlers(name: string) {
    return {
      onpointerdown: (e: PointerEvent) => {
        if (disabled || e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        presser.down(name, e.shiftKey);
      },
      onpointerup: () => presser.up(name),
      onpointercancel: () => presser.cancel(name),
      onlostpointercapture: () => presser.cancel(name),
      onkeydown: (e: KeyboardEvent) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat && !disabled) {
          e.preventDefault();
          e.stopPropagation();
          presser.down(name, e.shiftKey);
        }
      },
      onkeyup: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          presser.up(name);
        }
      },
    };
  }

  let wheelAcc = 0;
  function wheel(e: WheelEvent) {
    if (disabled) return;
    e.preventDefault();
    wheelAcc += e.deltaMode === 0 ? e.deltaY / 60 : e.deltaY;
    const steps = Math.trunc(wheelAcc);
    if (steps) {
      wheelAcc -= steps;
      turn(-steps); // wheel up = clockwise
    }
  }
</script>

{#snippet key(k: K)}
  <button
    class="key {k.cls ?? ''}"
    class:down={!!presser.shown[k.name]}
    class:long={presser.shown[k.name] === "long"}
    aria-label={k.aria ?? k.label}
    title={`${k.aria ?? k.label}${k.small ? ` (${k.small})` : ""}: click, or hold for a long press`}
    data-key={k.name}
    {disabled}
    {...handlers(k.name)}
  >
    <span class="kl">{k.label}</span>
    {#if k.small}<span class="ks">{k.small}</span>{/if}
  </button>
{/snippet}

<div class="rm08" style:--k={scale} data-face="rm08">
  <div class="front">
    <div class="side">
      {#each left as k (k.name)}{@render key(k)}{/each}
    </div>

    <div class="bezel" onwheel={wheel}>
      <div class="scaled" style:transform={`scale(${scale})`}>
        {@render screen()}
      </div>
      {#if asleep}<span class="asleep" title="The radio's screen is dark. Keys from here wake it and act at once.">☾</span>{/if}
    </div>

    <div class="side">
      <div class="knob" onwheel={wheel}>
        <button class="turn" {disabled} onclick={() => !disabled && turn(-1)} aria-label="Channel knob: one step back" title="Channel knob: −1 (or scroll)">‹</button>
        {@render key({ name: "PUSH", label: "PUSH", small: "hold options", cls: "push", aria: "Knob push" })}
        <button class="turn" {disabled} onclick={() => !disabled && turn(1)} aria-label="Channel knob: one step on" title="Channel knob: +1 (or scroll)">›</button>
      </div>
      {#each right as k (k.name)}{@render key(k)}{/each}
    </div>
  </div>

  <div class="mic" aria-label="The hand mic">
    <div class="ptt" title="PTT: never from Console">PTT</div>
    <div class="micbody">
      <div class="arrows">
        {@render key({ name: "UP", label: "▲", aria: "Up" })}
        {@render key({ name: "DOWN", label: "▼", aria: "Down" })}
      </div>
      <div class="micfn">
        {#each micTop as k (k.name)}{@render key(k)}{/each}
      </div>
      <div class="digits">
        {#each digits as d (d.name)}{@render key(d)}{/each}
      </div>
    </div>
  </div>
</div>

<style>
  .rm08 {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
    user-select: none;
    -webkit-user-select: none;
    touch-action: manipulation;
  }
  .front {
    display: flex;
    align-items: center;
    gap: 16px;
    background: var(--body);
    border-radius: 18px;
    padding: 20px 22px;
    box-shadow: var(--shadow);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 96px;
  }
  .bezel {
    position: relative;
    background: var(--bezel);
    border-radius: 10px;
    padding: 9px;
    width: calc(320px * var(--k) + 18px);
    height: calc(240px * var(--k) + 18px);
  }
  .scaled {
    width: 320px;
    height: 240px;
    transform-origin: 0 0;
  }
  .asleep {
    position: absolute;
    right: 1px;
    bottom: -2px;
    font-size: 9px;
    line-height: 1;
    color: #8a929c;
    pointer-events: none;
  }
  /* The channel knob: ridged, its push in the middle, a step either way at its sides. */
  .knob {
    display: grid;
    grid-template-columns: 1fr 58px 1fr;
    align-items: center;
    justify-items: center;
    height: 76px;
    border-radius: 38px;
    background: repeating-conic-gradient(from 0deg at 50% 50%, var(--key) 0 6deg, #23272d 6deg 10deg);
    border: 1px solid var(--key-edge);
  }
  .turn {
    border: 0;
    width: 100%;
    height: 100%;
    background: transparent;
    color: var(--key-text);
    font-size: 18px;
    cursor: pointer;
    padding: 0;
  }
  .turn:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .push {
    width: 58px;
    height: 58px;
    border-radius: 50%;
    min-height: 0;
    padding: 0;
  }
  .push .ks {
    font-size: 7px;
  }
  .mic {
    display: flex;
    align-items: stretch;
    gap: 0;
  }
  .ptt {
    width: 40px;
    border-radius: 10px 0 0 10px;
    background: #15171a;
    color: #4a5059;
    display: grid;
    place-items: center;
    font-size: 11px;
    writing-mode: vertical-rl;
    cursor: not-allowed;
  }
  .micbody {
    display: grid;
    grid-template-columns: auto auto auto;
    gap: 14px;
    align-items: center;
    background: var(--body);
    border-radius: 0 18px 18px 0;
    padding: 16px 18px;
    box-shadow: var(--shadow);
  }
  .arrows {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 56px;
  }
  .micfn {
    display: grid;
    grid-template-columns: repeat(2, 72px);
    gap: 8px;
  }
  .micfn .key:last-child {
    grid-column: 1 / 3;
  }
  .digits {
    display: grid;
    grid-template-columns: repeat(3, 56px);
    gap: 8px;
  }
  .key {
    position: relative;
    border: 1px solid var(--key-edge);
    border-radius: 8px;
    background: var(--key);
    color: var(--key-text);
    min-height: 40px;
    padding: 3px 6px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    cursor: pointer;
    transition: background 0.05s, transform 0.05s;
  }
  .key:hover:not(:disabled) {
    border-color: var(--blue);
  }
  .key:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .key.down {
    background: var(--blue);
    color: var(--blue-fg);
    transform: translateY(1px);
  }
  .key.long {
    background: var(--amber);
    color: #1a1400;
  }
  .kl {
    font-weight: 700;
    font-size: 14px;
    line-height: 1;
  }
  .ks {
    font-size: 9px;
    color: #9aa3ae;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .key.down .ks,
  .key.long .ks {
    color: inherit;
  }
</style>
