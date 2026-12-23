<script lang="ts">
  // A page that writes the radio's memory, on a radio that takes no writes (the RM-08's Ferrite writes no SPI flash
  // yet, core model.rs `spi_writes`): said once at the top, and the page's Write buttons are greyed with it.
  import { radio } from "../radio.svelte";
</script>

{#if radio.writeRefusal}
  <div class="pg-banner warn" role="note" data-k="writes-refused">{radio.writeRefusal}</div>
{/if}
