<script lang="ts">
  // An RM-08 found in its bootloader (the handshake's empty ACK, then stock's version request refused:
  // radio.usbFound.firmware "silent"): Console can't tell what it should get, so it asks. Each answer opens its
  // wizard at its first step; nothing writes until the owner starts a step there.
  import { rm08wizard } from "../rm08wizard.svelte";
  import type { WizardKind } from "../rm08steps";

  let { onpick = () => {} }: { onpick?: () => void } = $props();
  let unsure = $state(false);

  function pick(k: WizardKind) {
    rm08wizard.start(k);
    onpick();
  }
</script>

<div class="choice" role="group" aria-label="Radio in its bootloader" data-k="rm08-boot-choice">
  <p><strong>Your radio is waiting for an update. What do you want to do?</strong></p>
  <div class="ways">
    <button class="btn primary" onclick={() => pick("install")}>Install Ferrite</button>
    <button class="btn" onclick={() => pick("update")}>Update Ferrite</button>
    <button class="btn" onclick={() => pick("restore")}>Back to stock</button>
    <button class="btn quiet" aria-expanded={unsure} onclick={() => (unsure = !unsure)}>Not sure</button>
  </div>
  {#if unsure}
    <p class="sub" data-k="rm08-boot-unsure">
      Switch the radio off, then on again normally (no keys held), and connect it again. Console then sees whether it
      runs its stock firmware or Ferrite and offers the right step. A radio that only ever shows a blank screen after a
      failed update stays in its bootloader: choose Update Ferrite, or Back to stock with your backup.
    </p>
  {/if}
</div>

<style>
  .choice {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  p {
    margin: 0;
  }
  .sub {
    color: var(--sub);
  }
</style>
