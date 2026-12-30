<script lang="ts">
  // The Firmware page on the RT-880 (rt880update.svelte.ts): a slot image
  // (.bin) through the RT-880's stock bootloader. Install from a radio that runs rt880-ui (REBOOT, no PTT); a first
  // install and Recover with no session (PTT held at power-on, or a radio left in the bootloader): there nothing can
  // say which radio it is, so the owner does. Then its channel names' fonts and some of its
  // screens, which the file has too; a radio without them is told here, and they can go in by themselves.
  import { untrack } from "svelte";
  import { radio } from "../radio.svelte";
  import { FONTS, PLAIN, type Part } from "../rt880fonts";
  import { PAGES } from "../rt880pages";
  import { inVoice } from "../rt880block";
  import { rt880update as U } from "../rt880update.svelte";
  import { bridgeEnabled } from "../transport/bridge";
  import { saveLine } from "../download";
  import { APP_NAME, FIRMWARE_NAME, FIRMWARE_URL } from "../edition";

  const bridge = bridgeEnabled();
  let input: HTMLInputElement;
  let copyInput: HTMLInputElement;
  const connected = $derived((radio.phase === "connected" || radio.phase === "outdated") && radio.kind === "cable" && radio.shownModel?.update === "rt880");
  const idle = $derived(radio.phase === "idle");
  const mine = $derived(radio.info?.firmware ?? radio.hello?.firmware ?? "");
  const pct = $derived(U.total ? Math.round((U.done * 100) / U.total) : 0);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  const title = $derived(
    ({ rebooting: "Restarting into the bootloader", waiting: "Waiting for the bootloader", erasing: "Erasing", sending: "Sending", restarting: "Starting the new firmware", fonts: "Channel-name fonts", pages: "Some of its screens", copying: "Saving a copy", putting: "Putting a copy back", asking: "One more step", done: U.unchecked === null ? "Done" : "Installed, not checked", failed: "Stopped" } as Record<string, string>)[U.stage] ?? "",
  );

  /** The cable is still this job's. */
  const holds = $derived(U.holding && radio.phase === "updating");
  const noFonts = $derived(connected && U.lacks(FONTS) && !U.running);
  const noPages = $derived(connected && U.lacks(PAGES) && !U.running);
  const whence = (p: Part) => (U.fits(p) ? "The chosen file has them." : "Choose the file its firmware came in, then press Write what is missing.");
  $effect(() => {
    if (connected) untrack(() => void U.lookParts());
    else U.forget();
  });

  async function pick(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = "";
    if (f) await U.pick(f);
  }
  async function putBack(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = "";
    if (f) await U.putBack(f);
  }
</script>

<div class="page">
  <section class="card intro" data-k="rt880-update">
    <h1>Firmware for the RT-880</h1>
    <p class="warn" data-k="only">For the Radtel RT-880 without GPS alone: not the RT-880G, and no other model. {FIRMWARE_NAME} is experimental and unofficial.</p>
    <dl class="facts">
      <dt>Your radio</dt>
      <dd data-k="now">{connected ? `${radio.shownModel?.name}, ${mine || "?"}` : "not connected"}</dd>
      <dt>File</dt>
      <dd data-k="file" class="fname">{U.fileName || "none chosen"}</dd>
      {#if U.check}
        <dt>It is</dt>
        <dd data-k="what">
          {U.check.ours ? `${FIRMWARE_NAME} ${U.check.version ?? "(version unknown)"}` : `another image (not ${FIRMWARE_NAME})`}, {kb(U.check.file_len)}, {U.check.sealed ? "checksum good" : `crc32 ${U.check.crc32}`}{U.check.fonts === "file" ? ", with its channel-name fonts" : ""}{U.check.pages_for ? `${U.check.fonts === "file" ? " and" : ", with"} some of its screens` : ""}
        </dd>
      {/if}
    </dl>
    {#each U.check?.problems ?? [] as p (p)}
      <p class="err" data-k="problem">{p}</p>
    {/each}
    {#if U.check?.fonts === "missing" && !U.check.problems.length}
      <p class="warn" data-k="file-no-fonts">This file has no channel-name fonts in it: {PLAIN} after it, unless the radio has them already.</p>
    {/if}
    {#if U.overwritesVoice}
      <p class="warn" data-k="voice-prompts">
        This file's fonts and screens go where the stock firmware keeps its voice prompts. {FIRMWARE_NAME} doesn't use those, but should you go back to the stock firmware, it has no voice without them.
        {#if U.voiceCopied}<span data-k="voice-saved">{saveLine(U.voiceCopied, "A copy is saved")}</span> Keep that file: this page can put it back.
        {:else if connected}Save a copy of them now, or {APP_NAME} asks for it after the install: it writes nothing over them before that.
        {:else}The radio can't be asked for them before {FIRMWARE_NAME} runs, so {APP_NAME} has you save a copy after the install, before anything is written over them.{/if}
        Your channels and settings stay, and the calibration is never touched.
      </p>
      {#if connected && U.voice && !U.voiceCopied}<div class="row"><button class="btn" data-k="voice-save" disabled={U.running} onclick={() => U.saveVoice()}>Save the voice prompts…</button><span class="sub">It takes a few minutes.</span></div>{/if}
    {/if}
    {#if noFonts}
      <p class="warn" data-k="no-fonts">The radio's channel-name fonts are missing: {PLAIN}. {whence(FONTS)}</p>
    {/if}
    {#if noPages}
      <p class="warn" data-k="no-pages">Some of the radio's screens are missing: they say "Page missing" until they are written. {whence(PAGES)}</p>
    {/if}
    {#if U.check && !U.check.ours && !U.check.problems.length}
      <label class="confirm" data-k="other">
        <input type="checkbox" bind:checked={U.confirmOther} disabled={U.running} />
        This isn't {FIRMWARE_NAME}, and nothing in it says which radio it is for. I know it is for the RT-880 without GPS. It replaces the firmware, and {APP_NAME} can't talk to the radio afterwards. It goes in with PTT held at power-on, with First install and Recover below: installed without PTT it would start as if PTT were held, and may transmit. Nobody has tried sending such a file from here yet.
      </label>
    {/if}
    <div class="row">
      <input bind:this={input} type="file" accept=".bin" hidden onchange={pick} />
      <button class="btn" disabled={U.running} onclick={() => input.click()}>Choose a .bin…</button>
      <button class="btn primary" data-k="install" disabled={!connected || !U.canSend || U.needsPtt || U.running} onclick={() => U.install()}>Install</button>
      {#if noFonts || noPages}<button class="btn" data-k="missing" disabled={!U.canParts} onclick={() => U.installParts()}>Write what is missing</button>{/if}
      {#if !connected && !U.running && !holds}<span class="sub">Connect a radio that runs {FIRMWARE_NAME} over the cable to update it. For any other, see First install and Recover below.</span>{/if}
    </div>
    <p class="sub hint">Over the cable: the radio restarts into its bootloader by itself, no PTT, about two minutes in all. Only the firmware area is written, and the channel names' fonts and some of its screens in places of their own: channels and settings stay, and the bootloader and calibration are never touched.</p>
    <p class="sub hint" data-k="no-way-back"><strong>Going back to Radtel's firmware</strong> takes Radtel's own update program and firmware file, with PTT held at power-on. {APP_NAME} has neither and can't read the old firmware out of the radio, so get both before you install. It works: Radtel's V1.16 was put back on one radio, and {FIRMWARE_NAME} went on again over it. That was with {FIRMWARE_NAME}'s own tool; Radtel's program hasn't been tried for it.</p>
    <p class="sub hint" data-k="put-back">Did {APP_NAME} save a copy of the voice prompts (or of other data) from this radio? Put it back first, while {FIRMWARE_NAME} still runs. Nobody has heard the stock firmware speak after it yet.</p>
    <div class="row">
      <input bind:this={copyInput} type="file" accept=".json" hidden aria-label="Saved copy" onchange={putBack} />
      <button class="btn" data-k="copy-back" disabled={!connected || U.running} onclick={() => copyInput.click()}>Put a saved copy back…</button>
    </div>
    <p class="sub hint"><a href={FIRMWARE_URL} target="_blank" rel="noopener">{FIRMWARE_NAME} releases ↗</a></p>
  </section>

  {#if U.stage !== "pick" && U.stage !== "ready"}
    <section class="card" data-k="rt880-progress" aria-live="polite">
      <h2>{title}</h2>
      {#if U.stage === "erasing" || U.stage === "sending" || (["fonts", "pages", "copying", "putting"].includes(U.stage) && U.total)}
        <progress max={U.total} value={U.done}></progress>
        <p class="sub">{pct}%</p>
      {/if}
      <p class="sub" data-k="message">{U.message}</p>
      {#if U.error}<p class="err" role="alert" data-k="error">{U.error}</p>{/if}
      <div class="row">
        {#if U.stage === "waiting"}<button class="btn" data-k="stop" onclick={() => U.stop()}>Stop waiting</button>{/if}
        {#if U.stage === "failed" && holds}
          <button class="btn primary" data-k="again" disabled={!U.canSend} onclick={() => U.again()}>Try again</button>
          <button class="btn quiet" data-k="let-go" onclick={() => U.letGo()}>Let go of the cable</button>
        {:else if U.stage === "failed" && U.holding}<span class="sub" data-k="use-recover">The cable was let go. To go on, use First install and Recover below.</span>{/if}
      </div>
    </section>
  {/if}

  {#if U.old && connected}
    {@const n = U.old.at.length}
    {@const voice = U.old.at.some(inVoice)}
    <section class="card" data-k="old-data">
      {#if voice}
      <h2>The stock firmware's voice prompts are in their place</h2>
      <p class="sub" data-k="old-voice">
        {FIRMWARE_NAME} keeps {U.old.these.join(" and ")} where the stock firmware has its voice prompts. {FIRMWARE_NAME} doesn't use those, but should you go back to the stock firmware, it has no voice without them. Save a copy first: it takes a few minutes, and this page can put it back.
      </p>
      {/if}
      {#if !U.old.at.every(inVoice)}
      {#if !voice}<h2>There is already some data in their place</h2>{/if}
      <p class="sub">
        Where {FIRMWARE_NAME} keeps {U.old.these.join(" and ")}, the radio already has {n === 1 ? "a block" : `${n} blocks`} of 4 KB with data in {n === 1 ? "it" : "them"}, {n === 1 ? "" : "the first "}at
        <span class="fname">0x{Math.min(...U.old.at).toString(16)}</span>. It may be settings or records that were saved on the radio before {FIRMWARE_NAME} was installed: installing doesn't clear them. A write that was cut short can leave some too.
      </p>
      {/if}
      <p class="sub hint">{APP_NAME} doesn't write over it unasked. If you replace it, it is gone from the radio, so save a copy first and keep the file. {FIRMWARE_NAME}'s own channels and settings are kept somewhere else and stay, and the calibration is never touched. If you leave it, the radio still works, without what belongs there.</p>
      <div class="row">
        <button class="btn" data-k="old-save" disabled={U.running} onclick={() => U.saveOld()}>Save a copy…</button>
        <button class="btn danger" data-k="old-replace" disabled={!U.copied || !U.canParts} onclick={() => U.replaceOld()}>Replace it</button>
        {#if U.copied}<span class="sub" data-k="old-saved">{saveLine(U.copied, "Saved")}</span>{/if}
      </div>
    </section>
  {/if}

  <section class="card" data-k="rt880-recover">
    <h2>First install and Recover</h2>
    <p class="sub">For a radio on other firmware, one that doesn't start, or one an update stopped on. It must be switched off and on first: the steps below do that. The bootloader at the start of the chip is never written, so this can be tried again.</p>
    <ol class="sub">
      <li>Choose the file above: {FIRMWARE_NAME}'s <span class="fname">-slot.bin</span>, or the image to go back to.</li>
      <li>Turn the radio off, with the cable in.</li>
      <li>Press Wait for the radio (and pick the cable).</li>
      <li>Hold PTT and turn the radio on. Let go once it says it is erasing.</li>
    </ol>
    <label class="confirm" data-k="confirm-radio">
      <input type="checkbox" bind:checked={U.confirmRadio} disabled={U.running} />
      <span>This radio is a Radtel RT-880 <strong>without GPS</strong>, not the RT-880G. Its bootloader can't tell {APP_NAME} which radio it is, and takes the file whatever it is for. A wrong radio may be left without working firmware.</span>
    </label>
    <div class="row">
      <button class="btn primary" data-k="recover" disabled={!idle || !U.canSend || !U.confirmRadio || U.running} onclick={() => U.recover("cable")}>Wait for the radio…</button>
      {#if bridge}<button class="btn" data-k="recover-bridge" disabled={!idle || !U.canSend || !U.confirmRadio || U.running} onclick={() => U.recover("bridge")}>Over the bridge…</button>{/if}
      {#if !idle && !U.running && !holds}<span class="sub">Disconnect first.</span>{/if}
    </div>
  </section>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 760px;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 15px;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 14px;
    margin: 12px 0 0;
  }
  dt {
    color: var(--sub);
  }
  dd {
    margin: 0;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 10px;
  }
  .sub {
    color: var(--sub);
    margin: 0;
  }
  .hint {
    margin-top: 8px;
    font-size: 13px;
  }
  .fname {
    font-family: var(--mono, monospace);
  }
  .err {
    color: var(--red);
    margin: 8px 0 0;
  }
  .warn {
    color: var(--amber);
    margin: 8px 0 0;
  }
  .confirm {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin-top: 10px;
    cursor: pointer;
  }
  .btn.danger {
    border-color: var(--red);
    color: var(--red);
  }
  progress {
    width: 100%;
    margin-top: 10px;
  }
  ol {
    margin: 6px 0 0;
    padding-left: 20px;
  }
  li {
    margin: 2px 0;
  }
</style>
