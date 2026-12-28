<script lang="ts">
  /** A word about something that happened by itself. It stays until it is dismissed: the window may be in the background. */
  let { text, onclose }: { text: string; onclose: () => void } = $props();
</script>

<div class="notice-bar">
  <span>{text}</span>
  <button type="button" onclick={onclose}>Dismiss</button>
</div>

<style>
  /* like the banner about the connection, which it stands under when both are there */
  .notice-bar {
    display: flex;
    align-items: center;
    gap: 14px;
    max-width: 100%;
    padding: 0 14px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.25);
    font-size: var(--fs-ui);
    pointer-events: auto;
    animation: enter 0.18s var(--ease-out);
    --tw-enter-translate-y: -6px;
  }
  span {
    min-width: 0;
    padding: 8px 0;
    overflow-wrap: anywhere;
  }
  button {
    flex: none;
    min-height: 40px;
    padding: 0;
    background: none;
    border: 0;
    color: var(--accent-text);
    font-weight: 700;
  }
</style>
