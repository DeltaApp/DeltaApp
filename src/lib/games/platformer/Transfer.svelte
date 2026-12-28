<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import {
    clock,
    exportSlot,
    fileName,
    importRun,
    isRun,
    MAX_SIZE,
    SaveError,
    textOf,
    type Run,
    type Slot,
  } from './save';
  import Sheet from './Sheet.svelte';
  import { completion, roomById } from './world';

  interface Props {
    /** 0 to 2 */
    slot: number;
    /** what is in this slot now */
    run: Slot;
    /** imports into the slot; without it the sheet exports what is in there */
    onimport?: (run: Run) => void;
    onclose: () => void;
  }
  let { slot, run, onimport, onclose }: Props = $props();

  const id = $props.id();
  const text = untrack(() => (run && !onimport ? exportSlot(run) : ''));
  // made at once, so that saving it is an ordinary link
  const link = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  onDestroy(() => URL.revokeObjectURL(link));

  let field = $state<HTMLTextAreaElement>();
  let said = $state('');

  let picker = $state<HTMLInputElement>();
  let result = $state<HTMLElement>();
  let pasted = $state('');
  let over = $state(false);
  let error = $state('');
  let found = $state.raw<Run>();
  /** goes up with everything handed in, so a slow file never wins over a later one */
  let turn = 0;

  async function copy() {
    try {
      await field!.ownerDocument.defaultView!.navigator.clipboard.writeText(text);
      said = 'Copied. Paste it somewhere safe.';
    } catch {
      field!.focus();
      field!.select();
      said = 'The browser did not allow it. The text is selected: copy it now.';
    }
  }

  async function check(source: string | Blob) {
    const mine = ++turn;
    let read: Run | undefined;
    let why = '';
    try {
      read = importRun(typeof source === 'string' ? source : await textOf(source));
    } catch (e) {
      why =
        e instanceof SaveError
          ? e.message
          : 'This cannot be read. Choose the file again, or paste its text.';
    }
    if (mine !== turn) return;
    [found, error] = [read, why];
    await tick();
    result?.scrollIntoView({ block: 'nearest' });
  }

  function choose(file: File | undefined) {
    if (!file) return;
    pasted = '';
    void check(file);
  }

  function type() {
    if (pasted.trim()) return void check(pasted);
    turn++;
    [found, error] = [undefined, ''];
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    over = false;
    const file = e.dataTransfer?.files[0];
    if (file) return choose(file);
    pasted = e.dataTransfer?.getData('text').slice(0, MAX_SIZE + 1) ?? '';
    type();
  }
</script>

{#snippet about(what: string, r: Run)}
  <p class="about">
    <small>{what}</small>
    <strong>{roomById(r.mooring).name}</strong>
    <span class="tnum"
      >{clock(r.played)}, {completion(r)} % found{r.helped ? ', with help' : ''}</span
    >
    {#if r.finished}<span class="tnum done">Finished in {clock(r.finished)}</span>{/if}
  </p>
{/snippet}

{#if onimport}
  <div
    class="target"
    role="presentation"
    ondragover={(e) => {
      e.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={drop}
  >
    <Sheet title="Import into slot {slot + 1}" {onclose}>
      <input
        bind:this={picker}
        type="file"
        accept=".json,.txt,application/json,text/plain"
        hidden
        onchange={(e) => {
          choose(e.currentTarget.files?.[0]);
          // so that the same file can be chosen again
          e.currentTarget.value = '';
        }}
      />
      <div class={['drop', { over }]}>
        <button type="button" class="g-btn" data-first onclick={() => picker!.click()}
          >Choose a file</button
        >
        <span>or drop it here</span>
      </div>
      <label for="{id}-in">or paste its text</label>
      <textarea
        id="{id}-in"
        bind:value={pasted}
        rows="3"
        maxlength={MAX_SIZE + 1}
        spellcheck="false"
        autocomplete="off"
        oninput={type}
      ></textarea>
      <div bind:this={result} class="result" aria-live="polite">
        {#if error}
          <p class="form-error">{error}</p>
        {:else if found}
          {@render about('In this file', found)}
          {#if isRun(run)}{@render about(
              `In slot ${slot + 1} now, and gone when you replace it`,
              run,
            )}{/if}
        {/if}
      </div>
      {#if found}
        <div class="line">
          <button type="button" class="btn-primary" onclick={() => onimport(found!)}
            >{run ? 'Replace it' : 'Import'}</button
          >
          <button type="button" class="g-btn" onclick={onclose}
            >{run ? 'Keep what is there' : 'Cancel'}</button
          >
        </div>
      {/if}
    </Sheet>
  </div>
{:else if run}
  <Sheet title="Export slot {slot + 1}" {onclose}>
    {#if isRun(run)}
      {@render about('In this slot', run)}
    {:else}
      <p>This version of the game can't read this save. This is its text as it was stored.</p>
    {/if}
    <div class="line">
      <a class="btn-primary save" href={link} download={fileName(slot)} data-first>Save as a file</a
      >
      <button type="button" class="g-btn" onclick={copy}>Copy as text</button>
    </div>
    <p role="status">
      {said ||
        (isRun(run)
          ? 'Keep it wherever you like. It can be imported into any slot, here or on another device.'
          : 'Keep it wherever you like. It cannot be imported here.')}
    </p>
    <label for="{id}-out">The file as text</label>
    <textarea id="{id}-out" bind:this={field} readonly rows="6" value={text} spellcheck="false"
    ></textarea>
  </Sheet>
{/if}

<style>
  .target {
    display: contents;
  }
  .about {
    display: flex;
    flex-direction: column;
    margin: 0;
    font-size: var(--fs-ui);
  }
  .about span,
  small {
    color: var(--g-muted);
  }
  small {
    font-size: var(--fs-label);
  }
  .about strong {
    font-size: var(--fs-body);
  }
  .about .done {
    color: var(--g-gold);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .line > .g-btn {
    min-height: 44px;
  }
  .save {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }
  .save:hover {
    color: var(--g-accent-ink);
  }
  .drop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 12px;
    border: 1px dashed var(--g-line);
    border-radius: var(--radius);
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .drop.over {
    background: var(--accent-soft);
    border: 1px solid var(--g-accent);
  }
  label {
    margin-bottom: -6px;
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  textarea {
    width: 100%;
    padding: 8px 10px;
    background: var(--g-bg);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-family: var(--font-mono);
    font-size: var(--fs-label);
    line-height: 1.5;
    resize: vertical;
  }
  textarea:hover {
    border-color: var(--g-muted);
  }
  textarea:focus-visible {
    border-color: var(--g-accent);
    outline-offset: 0;
  }
  .result {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .result:empty {
    display: none;
  }
</style>
