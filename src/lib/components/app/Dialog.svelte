<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  /** A dialog, open as long as it is there. Escape closes it, and so does `close`: then `onclose` takes it away. */
  let {
    title,
    onclose,
    children,
  }: { title: string; onclose: () => void; children: Snippet<[close: () => void]> } = $props();

  const id = $props.id();
  let dialog = $state<HTMLDialogElement>();
  onMount(() => dialog?.showModal());
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby={id}>
  <h2 {id}>{title}</h2>
  {@render children(() => dialog?.close())}
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 32px));
    padding: 20px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.32);
    color: var(--text-color);
    /* opened from the list of channels, where nothing can be selected: a name to be typed can be copied */
    user-select: text;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 8px;
    font-size: var(--fs-h2);
    overflow-wrap: anywhere;
  }
  dialog :global(p:not(.form-error)) {
    margin: 0 0 16px;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  dialog :global(.form-error) {
    margin: 0 0 16px;
  }
  dialog :global(label) {
    display: block;
    margin-bottom: 6px;
    font-size: var(--fs-ui);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  dialog :global(input) {
    width: 100%;
    min-height: 44px;
    margin-bottom: 16px;
    padding: 10px 12px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  dialog :global(input::placeholder) {
    color: var(--muted);
  }
  dialog :global(input:hover) {
    border-color: var(--muted);
  }
  dialog :global(input:focus-visible) {
    border-color: var(--accent);
    outline-offset: 0;
  }
  dialog :global(.acts) {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  /* a domain on it can be longer than the dialog is wide */
  dialog :global(.acts button) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  dialog :global(.plain),
  dialog :global(.go) {
    min-height: 40px;
    padding: 0 16px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-weight: 600;
  }
  dialog :global(.go) {
    background: var(--danger-fill);
    border-color: var(--danger-fill);
    color: white;
  }
  dialog :global(.plain:hover) {
    background: var(--background-hover);
  }
  dialog :global(.go:hover:not(:disabled, [aria-disabled='true'])) {
    filter: brightness(1.1);
  }
  dialog :global(.go:is(:disabled, [aria-disabled='true'])) {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
