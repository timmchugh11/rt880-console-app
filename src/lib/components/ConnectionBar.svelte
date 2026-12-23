<script lang="ts">
  import { radio } from "../radio.svelte";
  import { theme, type ThemeMode } from "../theme.svelte";
  import { firmware } from "../firmware.svelte";
  import { migrate } from "../migrate.svelte";
  import { rt880update } from "../rt880update.svelte";
  import { rm08panel } from "../rm08panel.svelte";
  import { rm08install } from "../rm08install.svelte";
  import { rm08touch } from "../rm08touch.svelte";
  import { radioPick } from "../radiopick.svelte";
  import type { TransportKind } from "../transport";
  import { bridgeEnabled, bridgeUrl } from "../transport/bridge";
  import { DEV_TOOLS } from "../devtools";
  import { RM08_BUILD } from "../rm08build";
  import { OTHER_RADIOS, UNOFFICIAL_FIRMWARE } from "../edition";
  import { isTauri } from "../transport/native";
  import { olderThan } from "../version";
  import { flavourTag } from "../flavours";
  import { appUpdate, CONSOLE_DOWNLOADS } from "../updates.svelte";

  // The development bridge (tools/bridge.py) and the demo radio: developer builds only (devtools.ts).
  const bridge = bridgeEnabled();

  const avail = $derived(radio.available());
  // The release bundled with this Console (or a newer one online, UPD-25): a radio on an older Ferrite gets a gentle
  // pointer to the Update tab. UPD-37: the release of the flavour the radio runs (none of it here: no notice), never
  // another flavour's.
  // RT880 Console (OTHER_RADIOS off) has no release to compare with and asks nobody for one.
  if (OTHER_RADIOS) {
    void firmware.loadBundled();
    void appUpdate.check(); // UPD-26
  }
  const own = $derived(OTHER_RADIOS ? firmware.radioRelease : null);
  const moving = $derived(OTHER_RADIOS && migrate.running);
  const writing = $derived((OTHER_RADIOS && firmware.running) || moving || rt880update.running);
  const newer = $derived(radio.phase === "connected" && radio.info && own && olderThan(radio.info.firmware, own.version) ? own.version : "");
  let pin = $state("");
  /** An RM-08 job (install, update, back to stock) holds the radio: no connection may start or stop meanwhile. */
  const held = $derived(RM08_BUILD && !!rm08install.running);
  const heldWhy = !RM08_BUILD ? "" : "Console is working on the RM-08 (its install, update or Back to stock): wait until it is done";
  const themeIcon = $derived(theme.mode === "auto" ? "◐" : theme.mode === "light" ? "☀" : "☾");
  const themeName = $derived(theme.mode === "auto" ? `Auto (${theme.shown})` : theme.mode === "light" ? "Light" : "Dark");

  const status = $derived.by(() => {
    if (radio.retrying && (radio.phase === "idle" || radio.phase === "connecting")) return { dot: "busy", text: "Radio lost: reconnecting…" };
    if (radio.phase === "connecting") return { dot: "busy", text: "Connecting…" };
    if (radio.phase === "pin") return { dot: "busy", text: "The radio asks for its PIN" };
    if (radio.phase === "updating") return { dot: "busy", text: moving ? `Finishing the update on ${radio.label}` : `Firmware Update holds ${radio.label}` };
    if (radio.phase === "outdated")
      return { dot: "bad", text: `${radio.label}: ${radio.mismatch?.radioOld === false ? "update Console" : "update the radio"}` };
    if (radio.phase === "connected")
      return radio.notAnswering
        ? { dot: "bad", text: `${radio.label}: the radio isn't answering` }
        : { dot: "ok", text: `Connected: ${radio.label}` };
    if (RM08_BUILD && held) return { dot: "busy", text: "Console is working on the RM-08" };
    if (RM08_BUILD && radio.usbFound)
      return { dot: "bad", text: radio.usbFound.firmware === "stock" ? "RM-08 on its stock firmware (USB): see Firmware" : "RM-08 waiting in its bootloader, or not answering (USB): see Firmware" };
    return { dot: "off", text: "Disconnected" };
  });

  type Way = { kind: TransportKind | "touch"; name: string; how: string; rm08?: boolean };
  const ways: Way[] = [
    { kind: "cable", name: "Connect with cable", how: "Connect over the programming cable" },
    // the RT-880 has the cable alone (radios.ts)
    ...(OTHER_RADIOS ? [{ kind: "bluetooth" as TransportKind, name: "Connect with Bluetooth", how: "Connect over the radio's Bluetooth" }] : []),
    // The RM-08's USB HID: only where WebHID or the desktop app's hidapi is there.
    ...(RM08_BUILD && radio.available().usb === true ? [{ kind: "usb" as TransportKind, name: "Connect with USB", how: "Connect an RM-08 over its USB-C DATA port", rm08: true }] : []),
    // The RM-08 through a Ferrite Touch panel, over the network (rm08touch.svelte.ts)
    ...(RM08_BUILD ? [{ kind: "touch" as const, name: "Ferrite Touch", how: "Connect an RM-08 through a Ferrite Touch panel, over your network", rm08: true }] : []),
    ...(DEV_TOOLS ? [{ kind: "demo" as TransportKind, name: "Demo radio", how: "A simulated radio (developer builds)" }] : []),
  ];
  // The bar follows the picked radio (radiopick.svelte.ts): its own ways first, the first of them the primary one, the
  // other radio's after them, quieter. The cable and Bluetooth are the RT-950 Pro's; USB and Ferrite Touch the RM-08's.
  // Nothing is taken away: someone with both radios can still connect the other one (and the pick follows it).
  const forRm08 = $derived(RM08_BUILD && radioPick.slug === "rm08");
  const buttons = $derived.by(() => {
    const own = ways.filter((w) => w.kind === "demo" || !!w.rm08 === forRm08);
    const other = ways.filter((w) => w.kind !== "demo" && !!w.rm08 !== forRm08);
    return [...own.filter((w) => w.kind !== "demo"), ...other, ...own.filter((w) => w.kind === "demo")].map((w) => ({
      ...w,
      primary: w === own[0],
      quiet: other.includes(w),
    }));
  });
  function usable(w: Way): true | string {
    return w.kind === "touch" ? true : avail[w.kind] === true ? true : String(avail[w.kind]);
  }
  function go(w: Way) {
    if (w.kind === "touch") rm08touch.open = true;
    else void radio.connect(w.kind);
  }

  function sendPin(e: SubmitEvent) {
    e.preventDefault();
    void radio.submitPin(pin);
    pin = "";
  }
</script>

<div class="bar">
  <div class="status" role="status" aria-live="polite">
    <span class="dot {status.dot}"></span>
    <span class="text" title={radio.retrying ? `${radio.retrying.why} Console opens the same ${radio.label || "connection"} again by itself.` : undefined}>{status.text}</span>
    {#if radio.retrying}<button class="link" onclick={() => radio.stopRetry()} title="Stop reconnecting">Stop</button>{/if}
    {#if radio.keyNote || radio.note}<span class="note" class:warn={!!radio.keyNote}>· {radio.keyNote || radio.note}</span>{/if}
    {#if radio.phase === "connected" && radio.info}
      <!-- The radio in one line; its full details open from Live View's Radio button. -->
      <span class="strip"
        >{[radio.info.callsign || "no callsign", [radio.info.firmware, OTHER_RADIOS && flavourTag(radio.hello?.flavour ?? "")].filter(Boolean).join(" "), radio.info.build?.name, radio.kind === "cable" && radio.baud ? `${radio.baud} baud` : ""].filter(Boolean).join(" · ")}</span
      >
      {#if radio.info.build?.unofficial}
        <!-- SELF-5.1 (decision 466): not an official Ferrite release -->
        <span class="unofficial" data-k="unofficial" title={UNOFFICIAL_FIRMWARE}
          >Unofficial firmware</span
        >
      {/if}
      {#if newer}
        <a class="newer" href="#/firmware" data-k="newer" title="Ferrite {newer} is out. Update the radio from the Update tab: your channels and settings stay."
          >{newer} available</a
        >
      {/if}
    {/if}
    {#if OTHER_RADIOS && appUpdate.version}
      <!-- UPD-26: a newer Console: the download page -->
      <a class="newer" data-k="console-update" href={CONSOLE_DOWNLOADS} target="_blank" rel="noopener" title="Download the new Console">Console {appUpdate.version} available</a>
    {/if}
  </div>

  <div class="actions">
    {#if radio.phase === "idle"}
      {#each buttons as b (b.kind)}
        <button
          class="btn"
          class:primary={b.primary}
          class:other={b.quiet}
          data-k="connect-{b.kind}"
          disabled={usable(b) !== true || held}
          title={held ? heldWhy : usable(b) === true ? b.how : String(usable(b))}
          onclick={() => go(b)}>{b.name}</button
        >
      {/each}
      {#if bridge}
        <button class="btn" disabled={held} title={held ? heldWhy : `Development bridge: ${bridgeUrl()} (tools/bridge.py)`} onclick={() => radio.connectBridge()}>Bridge</button>
      {/if}
    {:else if radio.phase === "pin"}
      <form class="pin" onsubmit={sendPin}>
        <label for="pin">PIN</label>
        <input id="pin" type="password" inputmode="numeric" pattern="[0-9]{'{4,6}'}" maxlength="6" bind:value={pin} autocomplete="off" />
        <button class="btn primary" type="submit">Unlock</button>
        <button class="btn" type="button" onclick={() => radio.disconnect()}>Cancel</button>
      </form>
    {:else}
      <button
        class="btn"
        disabled={writing || (RM08_BUILD && !!rm08panel.busy) || held}
        title={held ? heldWhy : writing ? `${moving ? "Finish the update" : "Firmware Update"} is using the cable: wait until it is done` : undefined}
        onclick={() => radio.disconnect()}>Disconnect</button
      >
    {/if}
    <button class="btn quiet icon" popovertarget="theme-menu" title="Theme: {themeName}" aria-label="Theme: {themeName}">{themeIcon}</button>
    <div id="theme-menu" popover class="theme-menu" role="menu" aria-label="Theme">
      {#each [["light", "☀", "Light"], ["dark", "☾", "Dark"], ["auto", "◐", "Auto (follow the system)"]] as [m, ic, name] (m)}
        <button
          class="btn quiet"
          role="menuitemradio"
          aria-checked={theme.mode === m}
          class:on={theme.mode === m}
          popovertarget="theme-menu"
          popovertargetaction="hide"
          onclick={() => theme.set(m as ThemeMode)}><span class="ic" aria-hidden="true">{ic}</span>{name}</button
        >
      {/each}
    </div>
  </div>
</div>
{#if radio.error}
  <div class="err" role="alert">{radio.error} <button class="x" aria-label="Dismiss" onclick={() => (radio.error = "")}>×</button></div>
{/if}
{#if radio.mismatch}
  <!-- Decision 385: a radio on another link protocol is only updated; nothing else uses the link. -->
  <div class="err mismatch" role="alert" aria-label="Update needed">
    {radio.mismatch.text}
    {#if radio.mismatch.radioOld}<a href="#/firmware">Update the radio</a>{/if}
  </div>
{/if}
{#if radio.pinError}
  <div class="err" role="alert">{radio.pinError}</div>
{/if}

<style>
  /* the other radio's ways (the bar follows the pick): there, but quieter */
  .btn.other {
    color: var(--sub);
    background: transparent;
  }
  .bar {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .text {
    font-weight: 500;
  }
  .note {
    color: var(--sub);
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: var(--blue);
    cursor: pointer;
    text-decoration: underline;
  }
  .note.warn {
    color: var(--amber);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--dim);
    flex: none;
  }
  .dot.ok {
    background: var(--green);
  }
  .dot.busy {
    background: var(--amber);
  }
  .dot.bad {
    background: var(--red);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .pin {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .pin input {
    width: 90px;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
    letter-spacing: 0.2em;
  }
  .x {
    float: right;
    background: none;
    border: 0;
    color: inherit;
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
  }
  .err {
    position: absolute;
    top: 100%;
    left: 20px;
    right: 20px;
    margin-top: 6px;
    padding: 8px 12px;
    border: 1px solid var(--red);
    border-radius: 8px;
    background: var(--surface);
    color: var(--red);
  }
  .mismatch a {
    color: inherit;
    font-weight: 600;
    margin-left: 6px;
  }
  .newer {
    font-size: 12px;
    color: var(--blue);
    white-space: nowrap;
    text-decoration: none;
  }
  .newer:hover {
    text-decoration: underline;
  }
  .strip {
    color: var(--sub);
    font-size: 12px;
    margin-left: 10px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .icon {
    min-width: 36px;
    font-size: 16px;
    line-height: 1;
  }
  .theme-menu {
    position: fixed;
    inset: auto;
    top: 52px;
    right: 16px;
    margin: 0;
    padding: 6px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--surface);
    box-shadow: var(--shadow);
    color: var(--text);
  }
  .theme-menu:popover-open {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .theme-menu .btn {
    justify-content: flex-start;
    text-align: left;
  }
  .theme-menu .btn.on {
    color: var(--blue);
  }
  .theme-menu .ic {
    display: inline-block;
    width: 1.6em;
  }
  .unofficial {
    color: var(--amber);
    margin-left: 0.5em;
    white-space: nowrap;
  }
</style>
