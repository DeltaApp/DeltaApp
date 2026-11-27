<script lang="ts">
  /**
   * Shown only where the on-device classifier really ran: the /imgscan page, and chat images when
   * the person has turned on image scanning in Settings. It is never shown for unscanned images.
   */
  let { state }: { state: 'scanning' | 'clear' | 'flagged' } = $props();

  const label = $derived(
    state === 'scanning' ? 'Scanning on device' : state === 'clear' ? 'Clear' : 'Flagged',
  );
</script>

<span class="seal {state}" role="status">
  <span class="mark">{label}</span>
  <span class="venue">on device</span>
</span>

<style>
  .seal {
    display: inline-flex;
    align-items: stretch;
    border: 1px solid currentColor;
    border-radius: var(--radius-sm);
    font-size: var(--fs-label);
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    line-height: 1;
    transform: rotate(-1.5deg);
  }
  .mark,
  .venue {
    padding: 6px 8px;
  }
  .venue {
    border-left: 1px solid currentColor;
    font-weight: 600;
    opacity: 0.85;
  }
  .scanning {
    color: var(--muted);
  }
  .clear {
    color: var(--ok);
  }
  .flagged {
    color: var(--danger);
  }
</style>
