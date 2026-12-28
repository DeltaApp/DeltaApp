<script module lang="ts">
  /**
   * A picture out of text as CSS backgrounds: a letter is a pixel, a dot is nothing. `inks` has the colour of each letter,
   * and the element says with `--px` how big a pixel is.
   */
  export function pixels(rows: readonly string[], inks: Record<string, string>): string {
    const at = (n: number) => `calc(${n} * var(--px))`;
    const runs = rows.flatMap((row, y) =>
      [...row.matchAll(/([^.])\1*/g)].map(
        (run) =>
          `linear-gradient(${inks[run[1]]} 0 0) ${at(run.index)} ${at(y)} / ${at(run[0].length)} ${at(1)} no-repeat`,
      ),
    );
    return `width: ${at(rows[0].length)}; height: ${at(rows.length)}; background: ${runs.join(', ')}`;
  }

  const ARROWS: Record<string, [x: number, y: number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const CROSS = ['x...x', '.x.x.', '..x..', '.x.x.', 'x...x'];
</script>

<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  interface Props {
    /** what screen readers call it, and its heading unless it is bare */
    title: string;
    /** the way back: Escape and the cross. Without it only the buttons inside lead on */
    onclose?: () => void;
    /** for a chart and long texts */
    wide?: boolean;
    /** no card and no heading, only the keys and the focus */
    bare?: boolean;
    children: Snippet;
  }
  let { title, onclose, wide = false, bare = false, children }: Props = $props();

  const id = $props.id();
  let card: HTMLElement;

  const controls = () =>
    [
      ...card.querySelectorAll<HTMLElement>('button, a[href], input, textarea, [tabindex="0"]'),
    ].filter((el) => !el.matches(':disabled') && el.getClientRects().length > 0);

  onMount(() => {
    const before = card.ownerDocument.activeElement as HTMLElement | null;
    (
      card.querySelector<HTMLElement>('[data-first]') ??
      controls().find((el) => !el.matches('.shut')) ??
      card
    ).focus();
    return () =>
      // when everything else has changed: the focus goes back only if nobody else took it
      queueMicrotask(() => {
        const doc = before?.ownerDocument;
        if (doc?.activeElement === doc?.body) before?.focus({ preventScroll: true });
      });
  });

  function onkeydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const from = e.target as HTMLElement;
    const arrow = ARROWS[e.key];
    if (e.key === 'Escape' && onclose) onclose();
    // a gamepad comes in as keys that nobody pressed: the browser does nothing for those by itself
    else if (e.key === 'Enter' && !e.isTrusted) from.click();
    else if (arrow && !(e.isTrusted && from.matches('textarea'))) go(from, ...arrow);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** To the nearest control in that direction. Where there is none, the text goes on. */
  function go(from: HTMLElement, x: number, y: number) {
    const all = controls();
    const a = from.getBoundingClientRect();
    let next = all.includes(from) ? undefined : all[0];
    let least = Infinity;
    if (!next)
      for (const el of all) {
        const b = el.getBoundingClientRect();
        const ahead =
          x > 0
            ? b.left - a.right
            : x < 0
              ? a.left - b.right
              : y > 0
                ? b.top - a.bottom
                : a.top - b.bottom;
        const beside = x
          ? Math.max(b.top - a.bottom, a.top - b.bottom)
          : Math.max(b.left - a.right, a.left - b.right);
        // sideways only along the same line
        if (ahead < -1 || (x && beside >= 0)) continue;
        const far = ahead + Math.max(0, beside);
        if (far < least) [next, least] = [el, far];
      }
    if (next) next.focus();
    else card.scrollBy({ top: y * 80 });
  }
</script>

<div class={['g-veil', 'veil', { bare }]}>
  <!-- the app gives the focus to data-keys after it has moved the game -->
  <div
    bind:this={card}
    class={['card', { 'g-card': !bare, wide }]}
    role="dialog"
    aria-labelledby={id}
    tabindex="-1"
    data-keys
    {onkeydown}
  >
    {#if bare}
      <h2 {id} class="sr-only">{title}</h2>
    {:else}
      <header>
        <h2 {id}>{title}</h2>
        {#if onclose}
          <button type="button" class="shut" aria-label="Back" onclick={onclose}
            ><i style={pixels(CROSS, { x: 'currentColor' })}></i></button
          >
        {/if}
      </header>
    {/if}
    {@render children()}
  </div>
</div>

<style>
  .veil {
    grid-template-rows: minmax(0, 1fr);
    overflow: hidden;
  }
  .veil.bare {
    padding: 0;
    background: none;
  }
  .card {
    max-height: 100%;
    overflow: auto;
    overscroll-behavior: contain;
    outline: none;
  }
  .bare .card {
    width: 100%;
    height: 100%;
  }
  .card.g-card {
    width: min(380px, 100%);
    padding-top: 0;
  }
  .card.g-card.wide {
    width: min(860px, 100%);
  }
  header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    margin: 0 -16px;
    padding: 0 6px 0 16px;
    background: var(--g-panel);
    border-bottom: 1px solid var(--g-line);
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--fs-h3);
    font-weight: 800;
    line-height: 1.2;
  }
  .shut {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    background: none;
    color: var(--g-muted);
    border: 1px solid transparent;
    border-radius: var(--radius);
  }
  .shut:hover {
    background: var(--g-raised);
    color: var(--g-text);
  }
  .shut i {
    --px: 2px;
  }
  @media (pointer: coarse) {
    .shut {
      width: 44px;
      height: 44px;
    }
  }
</style>
