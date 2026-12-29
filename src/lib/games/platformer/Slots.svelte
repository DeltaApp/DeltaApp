<script lang="ts">
  import Help from './Help.svelte';
  import { clock, isRun, VERSION, type Run, type Settings, type Slot } from './save';
  import Sheet, { pixels } from './Sheet.svelte';
  import Transfer from './Transfer.svelte';
  import { TITLE } from './words';
  import { completion, roomById } from './world';

  interface Props {
    runs: Slot[];
    settings: Settings;
    onplay: (slot: number) => void;
    onnew: (slot: number) => void;
    ondelete: (slot: number) => void;
    onimport: (slot: number, run: Run) => void;
    onsettings: (settings: Settings) => void;
    /** `time` in milliseconds, `found` in percent */
    best?: { time?: number; found?: number };
  }
  let { runs, settings, onplay, onnew, ondelete, onimport, onsettings, best }: Props = $props();

  let open = $state<{ what: 'help' } | { what: 'export' | 'import' | 'delete'; slot: number }>();
  /** the slot whose further buttons are shown */
  let more = $state<number>();
  const close = () => (open = undefined);

  const toggle = (slot: number) => (more = more === slot ? undefined : slot);

  const first = $derived(Math.max(0, runs.findIndex(isRun)));
</script>

<div class="title-screen" inert={!!open}>
  <Sheet title={TITLE} bare>
    <div class="menu">
      <p class="name" aria-hidden="true">{TITLE}</p>
      <ol>
        {#each runs as run, slot (slot)}
          <li>
            <div class="slot">
              <button
                type="button"
                class="go"
                data-first={slot === first || undefined}
                aria-expanded={run && !isRun(run) ? more === slot : undefined}
                onclick={() => (isRun(run) ? onplay(slot) : run ? toggle(slot) : onnew(slot))}
              >
                <span class="sr-only">Slot {slot + 1}:</span>
                {#if isRun(run)}
                  <strong>{roomById(run.mooring).name}</strong>
                  <span class="tnum">{clock(run.played)} · {completion(run)} % found</span>
                  {#if run.finished}<span class="tnum done">Finished in {clock(run.finished)}</span>{/if}
                {:else if run}
                  {#if run.version > VERSION}
                    <strong>This save was made with a newer version</strong>
                    <span>Update the app to play it. You can also export or delete it.</span>
                  {:else}
                    <strong>This save can't be read</strong>
                    <span>You can export its text or delete it.</span>
                  {/if}
                {:else}
                  <strong>New game</strong>
                {/if}
              </button>
              <button type="button" class="more" aria-label="More for slot {slot + 1}" aria-expanded={more === slot} onclick={() => toggle(slot)}>
                <i style={pixels(['x.x.x'], { x: 'currentColor' })}></i>
              </button>
            </div>
            {#if more === slot}
              <div class="line">
                {#if run}<button type="button" class="g-btn" onclick={() => (open = { what: 'export', slot })}>Export</button>{/if}
                {#if !run || isRun(run)}<button type="button" class="g-btn" onclick={() => (open = { what: 'import', slot })}>Import</button>{/if}
                {#if run}<button type="button" class="g-btn" onclick={() => (open = { what: 'delete', slot })}>Delete</button>{/if}
              </div>
            {/if}
          </li>
        {/each}
      </ol>
      <button type="button" class="g-btn" onclick={() => (open = { what: 'help' })}>Sound, help and controls</button>
      {#if best?.time || best?.found}
        <p class="best tnum">
          {#if best.time}<span>Best time {clock(best.time)}</span>{/if}
          {#if best.found}<span>Most found {best.found} %</span>{/if}
        </p>
      {/if}
    </div>
  </Sheet>
</div>

{#if open?.what === 'help'}
  <Help {settings} {onsettings} onclose={close} />
{:else if open?.what === 'delete'}
  {const { slot } = $derived(open)}
  {const run = $derived(runs[slot])}
  <Sheet title="Delete slot {slot + 1}?" onclose={close}>
    <p>
      {#if isRun(run)}{roomById(run.mooring).name}, {clock(run.played)}, {completion(run)} % found.{:else}This version of the game can't read this save.{/if}
      This cannot be undone. An exported file stays yours.
    </p>
    <div class="line">
      <button type="button" class="g-btn" data-first onclick={close}>Keep it</button>
      <button
        type="button"
        class="g-btn"
        onclick={() => {
          // `slot` is gone as soon as the sheet is closed
          const at = slot;
          close();
          more = undefined;
          ondelete(at);
        }}>Delete</button
      >
    </div>
  </Sheet>
{:else if open}
  {const { slot, what } = $derived(open)}
  <Transfer
    {slot}
    run={runs[slot]}
    onclose={close}
    onimport={what === 'import'
      ? (run) => {
          const at = slot;
          close();
          more = undefined;
          onimport(at, run);
        }
      : undefined}
  />
{/if}

<style>
  .menu {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
    gap: 12px;
    min-height: 100%;
    padding: 12px;
  }
  .name {
    margin: 0 0 4px;
    font-size: 40px;
    font-weight: 800;
  }
  ol {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(400px, 100%);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .slot {
    display: flex;
    background: rgb(19 24 36 / 0.86);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  .go {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    min-width: 0;
    min-height: 54px;
    padding: 6px 12px;
    background: none;
    border: 0;
    text-align: left;
    font-size: var(--fs-ui);
  }
  .go span {
    color: var(--g-muted);
  }
  .go strong {
    font-size: var(--fs-body);
  }
  .go .done {
    color: var(--g-gold);
  }
  .more {
    display: grid;
    place-items: center;
    width: 44px;
    background: none;
    border: 0;
    color: var(--g-muted);
  }
  .more i {
    --px: 3px;
  }
  .line {
    display: flex;
    gap: 8px;
    padding-top: 8px;
  }
  .best {
    display: flex;
    gap: 16px;
    margin: 0;
    color: var(--g-gold);
    font-size: var(--fs-ui);
  }
</style>
