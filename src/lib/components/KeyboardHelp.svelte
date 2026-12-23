<script lang="ts">
  // The RT-880's own key names, and what stands in for the keys it hasn't got
  let { rt880 = false }: { rt880?: boolean } = $props();
</script>

<div class="card">
  <div class="label">Keyboard controls</div>
  <dl>
    <dt><kbd>0</kbd>–<kbd>9</kbd></dt>
    <dd>Digits</dd>
    <dt><kbd>Enter</kbd> <kbd>M</kbd></dt>
    <dd>{rt880 ? "MENU" : "MENU / OK"}</dd>
    <dt><kbd>Esc</kbd> <kbd>⌫</kbd></dt>
    <dd>{rt880 ? "EXIT" : "BACK"}</dd>
    <dt><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd></dt>
    <dd>{rt880 ? "▲ and ▼ (← is ▼, → is ▲; on an FM broadcast ← and → seek)" : "Arrows"}</dd>
    <dt><kbd>,</kbd> <kbd>.</kbd></dt>
    <dd>* and #</dd>
    <dt><kbd>S</kbd> <kbd>V</kbd></dt>
    <dd>{rt880 ? "The next slot, and V/M (hold * on the radio)" : "SLOT (A·B·C) and V/M"}</dd>
    <dt><kbd>Q</kbd> <kbd>W</kbd></dt>
    <dd>{rt880 ? "SIDE1 and SIDE2" : "SIDE1 (PF1) and SIDE2 (PF2)"}</dd>
    <dt><kbd>[</kbd> <kbd>]</kbd> wheel</dt>
    <dd>{rt880 ? "▼ and ▲ (the wheel over the radio)" : "Channel knob (the wheel over the radio)"}</dd>
    <dt><kbd>Shift</kbd> + key</dt>
    <dd>Long press</dd>
    <dt><kbd>?</kbd></dt>
    <dd>This list</dd>
  </dl>
  <p>Hold a key (or a drawn key) for 0.75 s for a long press, as on the radio. The keys go to the radio while Live View is up, except while you type in a box or a dialog is open. Remote keys never transmit: there is no PTT here.</p>
</div>

<style>
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 12px;
    margin: 10px 0 0;
    font-size: 13px;
  }
  dt {
    text-align: right;
    white-space: nowrap;
  }
  dd {
    margin: 0;
    color: var(--sub);
  }
  p {
    margin: 12px 0 0;
    font-size: 12px;
    color: var(--sub);
  }
</style>
