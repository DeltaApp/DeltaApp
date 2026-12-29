<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { scoreText } from '../registry';
  import { maxMines, MAX_HEIGHT, MAX_WIDTH, MIN_SIDE, SIZES } from './rules';
  import { type Settings, type SizeId, validSize } from './save';
  import { maxSolvable } from './solver';

  interface Props {
    settings: Settings;
    /** there is a game that a new one would end */
    running: boolean;
    best: (board: string) => number | undefined;
    /** question marks and guessing count from the next click on */
    onchange: (part: Partial<Settings>) => void;
    /** a new game in this size */
    onplay: (part: Pick<Settings, 'size' | 'own'>) => void;
    onclose: () => void;
  }
  let { settings, running, best, onchange, onplay, onclose }: Props = $props();

  const NAMES: Record<SizeId, string> = { beginner: 'Beginner', intermediate: 'Intermediate', expert: 'Expert', own: 'Own size' };
  const uid = $props.id();
  let form: HTMLFormElement;
  let size = $state(untrack(() => settings.size));
  // null while a field is empty
  let own = $state<{ width: number | null; height: number | null; mines: number | null }>(untrack(() => ({ ...settings.own })));

  const chosen = $derived(size === 'own' ? validSize(own) : SIZES[size]);
  const most = $derived(maxMines(own.width ?? MIN_SIDE, own.height ?? MIN_SIDE));
  const lucky = $derived(!!chosen && chosen.mines > maxSolvable(chosen.width, chosen.height));

  onMount(() => form.querySelector<HTMLElement>('input:checked')?.focus());

  function play(e: SubmitEvent) {
    e.preventDefault();
    if (chosen) onplay({ size, own: validSize(own) ?? settings.own });
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    onclose();
  }
</script>

<div class="g-veil">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions Escape is the way back -->
  <form class="g-card" aria-labelledby="{uid}-title" bind:this={form} onsubmit={play} onkeydown={key}>
    <h2 id="{uid}-title">Options</h2>
    <fieldset>
      <legend>Size</legend>
      {#each Object.entries(NAMES) as [id, name] (id)}
        {const dims = $derived(id === 'own' ? undefined : SIZES[id as keyof typeof SIZES])}
        {const time = $derived(best(id))}
        <label class="size">
          <input type="radio" name="{uid}-size" value={id} bind:group={size} />
          <span>{name}</span>
          {#if dims}<small class="tnum">{dims.width} × {dims.height}, {dims.mines} mines</small>{/if}
          {#if time !== undefined}<b class="tnum" title="Your best time">{scoreText(time, 'time')}</b>{/if}
        </label>
      {/each}
    </fieldset>
    {#if size === 'own'}
      <div class="own">
        <label>Width <input type="number" min={MIN_SIDE} max={MAX_WIDTH} required bind:value={own.width} /></label>
        <label>Height <input type="number" min={MIN_SIDE} max={MAX_HEIGHT} required bind:value={own.height} /></label>
        <label>Mines <input type="number" min="1" max={most} required bind:value={own.mines} /></label>
      </div>
      <p>{MIN_SIDE} to {MAX_WIDTH} wide, {MIN_SIDE} to {MAX_HEIGHT} high, up to {most} mines. Your own sizes have no best time.</p>
    {/if}
    <label class="check">
      <input type="checkbox" checked={settings.noGuess} onchange={(e) => onchange({ noGuess: e.currentTarget.checked })} />
      <span>
        No guessing
        <small>{lucky ? 'Not with this many mines: some boards will need luck.' : 'From the next game: logic alone clears the field.'}</small>
      </span>
    </label>
    <label class="check">
      <input type="checkbox" checked={settings.questions} onchange={(e) => onchange({ questions: e.currentTarget.checked })} />
      <span>Question marks <small>Mark a flag again to turn it into one.</small></span>
    </label>
    <button class="btn-primary">New game</button>
    <button type="button" class="g-btn" onclick={onclose}>{running ? 'Back to the game' : 'Back'}</button>
  </form>
</div>

<style>
  .g-card {
    gap: 10px;
    margin: auto;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 2px;
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  label {
    font-size: var(--fs-ui);
  }
  .size {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 0 10px;
    min-height: 36px;
    cursor: pointer;
  }
  .size small {
    grid-column: 2;
    line-height: 1.2;
  }
  .size b {
    grid-area: 1 / 3 / span 2;
    color: var(--g-gold);
  }
  .size input {
    grid-row: 1 / span 2;
  }
  small {
    color: var(--g-muted);
    font-size: var(--fs-label);
    font-weight: 400;
  }
  input[type='radio'],
  input[type='checkbox'] {
    width: 18px;
    height: 18px;
    margin: 0;
  }
  .own {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .own input {
    width: 100%;
    min-height: 36px;
    padding: 4px 8px;
    background: var(--g-bg);
    color: var(--g-text);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  .own input:invalid {
    border-color: var(--g-bad);
  }
  .check {
    display: flex;
    align-items: start;
    gap: 10px;
    cursor: pointer;
  }
  .check small {
    display: block;
  }
  @media (pointer: coarse) {
    .size,
    .check,
    .own input {
      min-height: 44px;
    }
  }
</style>
