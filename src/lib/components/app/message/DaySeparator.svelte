<script lang="ts">
  /** `fresh`: not a day, but where the unread messages begin */
  let { label, fresh = false }: { label: string; fresh?: boolean } = $props();
</script>

<div class={['day', { fresh }]} role="separator" aria-label={label}>
  <span class="tnum">{label}</span>
</div>

<style>
  .day {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 14px 16px 6px 16px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
    pointer-events: none;
    user-select: none;
  }
  .day::before,
  .day::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--rule);
  }
  .day::before {
    flex: none;
    width: calc(var(--lane-w) - 12px);
  }
  .day.fresh {
    color: var(--accent-text);
    font-weight: 700;
  }
  .day.fresh::before,
  .day.fresh::after {
    background: var(--accent);
  }
</style>
