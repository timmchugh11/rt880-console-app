<script lang="ts">
  import Wordmark from "../components/Wordmark.svelte";
  import { isTauri } from "../transport/native";
  import { APP_NAME, APP_VERSION as version, BASED_ON, CREDIT, DATA_URL, FERRITE_URL, FIRMWARE_NAME, HAS_DATA, LICENCE_URL, RADIO_NAME, RELEASES_URL, REQUIRED_NOTICE, SUPPORT_URL, TILES_URL } from "../edition";
  import { appFetch } from "../appfetch";
  import { saveDebugInfo } from "../debugdump";
  import { saveLine } from "../download";
  import { radio } from "../radio.svelte";
  let debugNote = $state("");
  async function saveDebug() {
    debugNote = radio.connectedLink ? "Asking the radio about itself…" : "";
    try {
      const r = await saveDebugInfo();
      debugNote = r.status === "cancelled" ? saveLine(r, "Saved") : `${saveLine(r, "Saved")} Attach it to your report.`;
    } catch (e) {
      debugNote = `Not saved: ${(e as Error).message}`;
    }
  }
  const shell = isTauri() ? "desktop app (Tauri)" : "web";
  // The third-party notices (tools/thirdparty.py, about 500 KB), fetched only when opened.
  let notices = $state("");
  async function openNotices(e: Event) {
    if (!(e.currentTarget as HTMLDetailsElement).open || notices) return;
    try {
      const r = await appFetch("THIRD-PARTY-LICENSES.md");
      notices = r.ok ? await r.text() : "The notices didn't load.";
    } catch {
      notices = "The notices didn't load.";
    }
  }
</script>

<div class="card about">
  <Wordmark size={44} />
  <p>
    {APP_NAME} is an unofficial companion app for the {RADIO_NAME} running {FIRMWARE_NAME}: the radio's screen and keys on
    the computer, its channels, zones and settings read and written, and its firmware installed and updated. It is for no
    other radio: not the RT-880G, not any other model.
  </p>
  <p data-k="credit">{CREDIT}</p>
  <p class="sub">
    Made from {BASED_ON}, changed for the RT-880. The screens, the editors and the link to the radio are Ferrite's work. For
    Ferrite's own radios use Ferrite Console, from <a href={FERRITE_URL} target="_blank" rel="noopener">ferritefw.dev</a>. Please don't take
    questions about this app to the Ferrite project.
    {#if SUPPORT_URL}Questions about this app: <a href={SUPPORT_URL} target="_blank" rel="noopener">{SUPPORT_URL.replace("https://", "")}</a>.{/if}
    {#if RELEASES_URL}Its releases: <a href={RELEASES_URL} target="_blank" rel="noopener">{RELEASES_URL.replace("https://", "")}</a>.{/if}
  </p>
  <p class="warn">Experimental: tried on one RT-880. Nothing here is approved or tested for compliance. You are responsible for what your radio transmits.</p>
  <dl>
    <dt>Version</dt>
    <dd>{version} ({shell})</dd>
    <dt>Licence</dt>
    <dd><a href={LICENCE_URL} target="_blank" rel="noopener">PolyForm Noncommercial 1.0.0</a>: free for noncommercial use.<br />{REQUIRED_NOTICE}</dd>
    <dt>Protocol</dt>
    <dd>Ferrite link protocol 1, the same code as the radio's (ferrite-core, compiled to WebAssembly)</dd>
    <dt>Connection</dt>
    <dd>The programming cable ({isTauri() ? "" : "Web Serial, "}115200 8N1; 230400 with Live View's High speed)</dd>
    <dt>Network</dt>
    <dd>
      This app asks no server for anything by itself: no updates, no statistics.
      {#if HAS_DATA}Add channels asks {DATA_URL.replace(/^https?:\/\//, "")} for its data when you open it{TILES_URL ? ", and its map a tile server" : ""}.{/if}
    </dd>
    <dt>Never</dt>
    <dd>Keys the radio itself, or writes its calibration or bootloader</dd>
  </dl>
  <div class="debug">
    <button class="btn" onclick={saveDebug}>Save debug info…</button>
    <span class="sub">
      For a bug report: what Console runs on, the connection, the radio, and Console's recent log (the link's requests and answers,
      writes and errors). Save it right after the problem; if Console was closed since, the last session's log is in it too. It holds no PIN; it does name the radio's callsign and ID, and the channels a write's read back found different.
    </span>
    {#if debugNote}<p class="sub" role="status">{debugNote}</p>{/if}
    {#if radio.crash}
      <!-- SAFE-8.2: the radio's last start followed a crash or a hang (its readback's restart line) -->
      <p class="crash" data-k="radio-crash">
        The radio restarted after a {radio.crash.after === "fault" ? `crash at ${radio.crash.pc}` : "hang"} ({radio.crash.inARow} in a row,
        firmware {radio.crash.firmware}). The debug info holds it: save it and send it with what you were doing.
      </p>
    {/if}
  </div>
  <details ontoggle={openNotices}>
    <summary>Third-party licences</summary>
    <p class="sub">
      {APP_NAME} includes the work of others: Rust crates, the Svelte, Tauri and Leaflet packages, and the JetBrains Mono and
      Barlow fonts. Their licences, in full:
    </p>
    <pre class="notices">{notices || "Loading..."}</pre>
  </details>
</div>

<style>
  .about {
    max-width: 640px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  p {
    margin: 0;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 14px;
    margin: 0;
  }
  dt {
    color: var(--sub);
  }
  dd {
    margin: 0;
  }
  .warn {
    color: var(--amber);
  }
  .debug {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .crash {
    flex-basis: 100%;
    margin: 0;
    color: var(--red);
  }
  .debug .btn {
    flex: none;
  }
  summary {
    cursor: pointer;
    color: var(--sub);
  }
  details[open] summary {
    margin-bottom: 8px;
  }
  .notices {
    max-height: 420px;
    overflow: auto;
    font-size: 11px;
    white-space: pre-wrap;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 10px;
    margin: 8px 0 0;
  }
  .sub {
    color: var(--sub);
    font-size: 13px;
  }
</style>
