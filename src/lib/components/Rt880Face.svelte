<script lang="ts">
  // The RT-880's front, after the radio itself: the antenna, the second antenna's
  // connector and the volume knob on top, ALARM and the light on its shoulder, PTT, SIDE1 and SIDE2 down the left edge,
  // the screen, then one key block: MENU (a green dash), the ▲▼ rocker and EXIT (an orange double dash) over the 3 x 4
  // keypad. The small words on * and # are what they do held in this firmware. PTT and ALARM are drawn, never pressed
  // from here: remote keys never transmit, and the link has no ALARM key.
  import type { Snippet } from "svelte";
  import { presser, turn } from "../press.svelte";

  let { screen, scale = 1.5, disabled = false, asleep = false }: { screen: Snippet; scale?: number; disabled?: boolean; asleep?: boolean } = $props();

  type K = { name: string; label: string; small?: string; aria?: string };
  const digits: K[] = [
    { name: "1", label: "1", small: ".!<" },
    { name: "2", label: "2", small: "ABC" },
    { name: "3", label: "3", small: "DEF" },
    { name: "4", label: "4", small: "GHI" },
    { name: "5", label: "5", small: "JKL" },
    { name: "6", label: "6", small: "MNO" },
    { name: "7", label: "7", small: "PQRS" },
    { name: "8", label: "8", small: "TUV" },
    { name: "9", label: "9", small: "WXYZ" },
    { name: "STAR", label: "*", small: "V/M", aria: "Star" },
    { name: "0", label: "0", small: "␣" },
    { name: "HASH", label: "#", small: "LOCK", aria: "Hash" },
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
      // Keyboard activation of the focused button (Enter/Space on it): a short press.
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

{#snippet key(name: string, cls: string, what: string, inner: Snippet)}
  <button
    class="key {cls}"
    class:down={!!presser.shown[name]}
    class:long={presser.shown[name] === "long"}
    aria-label={what}
    title={`${what}: click, or hold for a long press`}
    {disabled}
    {...handlers(name)}
  >
    {@render inner()}
  </button>
{/snippet}

<div class="face" style:--k={scale} data-k="rt880-face">
  <div class="top">
    <div class="antenna" title="Antenna 1: VHF and UHF"></div>
    <div class="sma" title="Antenna 2: HF and 800 MHz"></div>
    <div class="vol" title="On, off and volume (not remote)"></div>
  </div>

  <div class="bodyrow">
    <div class="sidekeys">
      <!-- PTT is drawn but never pressed from Console: remote keys never transmit (LINK-19). -->
      <div class="ptt" title="PTT: never from Console">PTT</div>
      {#snippet side1()}<span class="sl">SIDE1</span>{/snippet}
      {#snippet side2()}<span class="sl">SIDE2</span>{/snippet}
      {@render key("SIDE1", "side tall", "SIDE1", side1)}
      {@render key("SIDE2", "side", "SIDE2", side2)}
    </div>

    <div class="body">
      <div class="shoulder">
        <div class="alarm" title="ALARM: on the radio only (it switches the antenna)"></div>
        <div class="led" title="The light"></div>
      </div>
      <div class="plate">RT-880</div>

      <div class="bezel" onwheel={wheel}>
        <div class="scaled" style:transform={`scale(${scale})`}>
          {@render screen()}
        </div>
        <!-- The radio's backlight is off: a small mark on the bezel; Console keys wake it and act at once (DISP-15.1). -->
        {#if asleep}<span class="asleep" title="The radio's screen is dark. Keys from here wake it and act at once.">☾</span>{/if}
      </div>

      <div class="pad">
        {#snippet menu()}<span class="dash green"><i></i></span><span class="kn">MENU</span>{/snippet}
        {#snippet exit()}<span class="dash orange"><i></i><i></i></span><span class="kn">EXIT</span>{/snippet}
        {#snippet up()}<span class="arrow">▲</span>{/snippet}
        {#snippet downk()}<span class="arrow">▼</span>{/snippet}
        {@render key("MENU", "fn", "MENU", menu)}
        <div class="rocker">
          {@render key("UP", "half", "Up", up)}
          {@render key("DOWN", "half", "Down", downk)}
        </div>
        {@render key("BACK", "fn", "EXIT", exit)}
        {#each digits as d (d.name)}
          {#snippet digit()}<span class="kl">{d.label}</span><span class="ks">{d.small}</span>{/snippet}
          {@render key(d.name, "digit", `${d.aria ?? d.label} (${d.small === "␣" ? "space" : d.small})`, digit)}
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
  .face {
    --screen-w: calc(240px * var(--k));
    --legend: #4fb58c;
    --dash: #e0893f;
    display: inline-flex;
    flex-direction: column;
    align-items: stretch;
    user-select: none;
    -webkit-user-select: none;
    touch-action: manipulation;
  }
  .top {
    display: flex;
    align-items: flex-end;
    height: 44px;
    padding: 0 44px 0 calc(58px + 26px);
  }
  .antenna {
    width: 74px;
    height: 44px;
    border-radius: 5px 5px 0 0;
    background: #15171a;
    border: 1px solid var(--key-edge);
    border-bottom: 0;
  }
  .sma {
    width: 30px;
    height: 26px;
    margin-left: 44px;
    border-radius: 4px 4px 0 0;
    background: repeating-linear-gradient(0deg, #b08d3c 0 3px, #8a6d2c 3px 5px);
    opacity: 0.75;
  }
  .vol {
    width: 92px;
    height: 38px;
    margin-left: auto;
    border-radius: 8px 8px 0 0;
    background: repeating-linear-gradient(90deg, var(--key) 0 9px, #23272d 9px 14px);
    border: 1px solid var(--key-edge);
    border-bottom: 0;
  }
  .bodyrow {
    display: flex;
    align-items: flex-start;
  }
  .sidekeys {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 58px;
    padding-top: 84px;
  }
  .ptt {
    height: 132px;
    border-radius: 10px 0 0 10px;
    background: #15171a;
    color: #4a5059;
    display: grid;
    place-items: center;
    font-size: 12px;
    cursor: not-allowed;
  }
  .body {
    background: var(--body);
    border-radius: 24px 24px 34px 34px;
    padding: 10px 24px 24px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: var(--shadow);
  }
  .shoulder {
    display: flex;
    justify-content: space-between;
    height: 11px;
    padding: 0 38px 0 82px;
  }
  .alarm,
  .led {
    height: 11px;
    border-radius: 4px;
  }
  .alarm {
    width: 46px;
    background: #d9641e;
    cursor: not-allowed;
  }
  .led {
    width: 40px;
    background: #7fae2a;
  }
  .plate {
    background: var(--bezel);
    color: #d9dee4;
    border-radius: 6px;
    height: 24px;
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.12em;
  }
  .bezel {
    position: relative;
    background: var(--bezel);
    border-radius: 12px;
    padding: 9px;
    width: calc(var(--screen-w) + 18px);
    height: calc(320px * var(--k) + 18px);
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
  .scaled {
    width: 240px;
    height: 320px;
    transform-origin: 0 0;
  }
  .pad {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px 14px;
    margin-top: 4px;
    padding: 12px;
    border-radius: 14px;
    background: #17191d;
  }
  .key {
    border: 1px solid var(--key-edge);
    border-radius: 9px;
    background: var(--key);
    color: var(--key-text);
    min-height: 38px;
    padding: 3px 8px;
    display: flex;
    align-items: center;
    justify-content: center;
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
  .digit {
    gap: 7px;
  }
  .kl {
    font-weight: 700;
    font-size: 20px;
    line-height: 1;
  }
  .ks {
    font-size: 12px;
    color: var(--legend);
    letter-spacing: 0.04em;
  }
  .kn {
    font-size: 10px;
    letter-spacing: 0.08em;
    opacity: 0.75;
  }
  .fn {
    flex-direction: column;
    gap: 7px;
    min-height: 64px;
  }
  .dash {
    display: flex;
    gap: 4px;
  }
  .dash i {
    width: 26px;
    height: 5px;
    border-radius: 2px;
    background: var(--legend);
  }
  .dash.orange i {
    width: 17px;
    background: var(--dash);
  }
  .rocker {
    display: flex;
    flex-direction: column;
    background: #0f1114;
    border-radius: 11px;
  }
  .rocker .key {
    flex: 1;
    min-height: 0;
    padding: 0;
  }
  .rocker .key:first-child {
    border-radius: 11px 11px 3px 3px;
  }
  .rocker .key:last-child {
    border-radius: 3px 3px 11px 11px;
  }
  .arrow {
    font-size: 13px;
    line-height: 1;
  }
  .key.down .ks,
  .key.long .ks {
    color: inherit;
  }
  .side {
    border-radius: 9px 0 0 9px;
    min-height: 46px;
    padding: 2px;
  }
  .side.tall {
    min-height: 104px;
  }
  .sl {
    font-size: 11px;
    font-weight: 700;
  }
  @media (max-width: 560px) {
    .body {
      padding: 10px 10px 16px;
      border-radius: 18px;
    }
    .top {
      padding: 0 20px 0 70px;
    }
  }
</style>
