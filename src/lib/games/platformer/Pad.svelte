<script lang="ts">
  import { pixels } from './Sheet.svelte';
  import { KEY } from './state';

  /** Buttons for fingers and the mouse. `onkeys` gets the bits of everything that is held, whenever a finger comes, moves or goes. */
  let { squall, onkeys }: { squall: boolean; onkeys: (mask: number) => void } = $props();

  let mask = $state(0);
  /** what each finger holds, by the id of its pointer */
  const fingers = new Map<number, number>();

  function hold(finger: number, bits: number) {
    if (bits) fingers.set(finger, bits);
    else fingers.delete(finger);
    let now = 0;
    for (const b of fingers.values()) now |= b;
    // also when nothing changed: the game forgets what is held when it opens a sheet
    onkeys((mask = now));
  }

  function press(e: PointerEvent, bits: number) {
    // keeps the focus where the keys are, and the browser from making a click, a drag or a selection of it
    e.preventDefault();
    if (e.button) return;
    // the first finger on the glass: whatever another one still held was never let go here
    if (e.pointerType === 'touch' && e.isPrimary) fingers.clear();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    hold(e.pointerId, bits);
  }
  const release = (e: PointerEvent) => hold(e.pointerId, 0);

  /** where the finger on the walking pad came down */
  let from = 0;
  function walk(e: PointerEvent) {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const side = (e.clientX - box.left) / box.width - 0.5;
    const low = (e.clientY - box.top) / box.height > 0.76;
    const down = low && (e.clientY - from > 20 || Math.abs(side) < 0.18);
    return (
      (Math.abs(side) < (down ? 0.18 : 0.04) ? 0 : side < 0 ? KEY.LEFT : KEY.RIGHT) |
      (down ? KEY.DOWN : 0)
    );
  }

  const ARROW = ['....x', '...xx', '..xxx', '.xxxx', '..xxx', '...xx', '....x'];
  const UP = [
    '...x...',
    '..xxx..',
    '.xx.xx.',
    'xx...xx',
    '...x...',
    '..xxx..',
    '.xx.xx.',
    'xx...xx',
  ];
  const STAR = [
    '....y....',
    '.y..y..y.',
    '..y.w.y..',
    '....w....',
    'yyww.wwyy',
    '....w....',
    '..y.w.y..',
    '.y..y..y.',
    '....y....',
  ];
  const WIND = [
    '......xx..',
    '.xxxxx..x.',
    '........x.',
    'xxxxxxxx..',
    '..........',
    '..xxxxxx..',
    '........x.',
    '......xx..',
  ];
  const INKS = { x: 'currentColor', y: '#ffca66', w: '#fff5d2' };
</script>

<div class="pad" role="group" aria-label="Touch controls" oncontextmenu={(e) => e.preventDefault()}>
  <div
    class="walk"
    role="group"
    aria-label="Walk: slide left or right, slide down to drop through planks"
    onpointerdown={(e) => {
      from = e.clientY;
      press(e, walk(e));
    }}
    onpointermove={(e) =>
      (e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId) && hold(e.pointerId, walk(e))}
    onlostpointercapture={release}
  >
    <i class={['left', { on: mask & KEY.LEFT }]} style={pixels(ARROW, INKS)}></i>
    <i class={['right', { on: mask & KEY.RIGHT }]} style={pixels(ARROW, INKS)}></i>
    <i class={['down', { on: mask & KEY.DOWN }]} style={pixels(ARROW, INKS)}></i>
  </div>
  <div class="deeds">
    {#if squall}
      <button
        type="button"
        tabindex="-1"
        class={['squall', { on: mask & KEY.SQUALL }]}
        onpointerdown={(e) => press(e, KEY.SQUALL)}
        onlostpointercapture={release}
      >
        <i style={pixels(WIND, INKS)}></i>Squall
      </button>
    {/if}
    <button
      type="button"
      tabindex="-1"
      class={['flare', { on: mask & KEY.FLARE }]}
      onpointerdown={(e) => press(e, KEY.FLARE)}
      onlostpointercapture={release}
    >
      <i style={pixels(STAR, INKS)}></i>Flare
    </button>
    <button
      type="button"
      tabindex="-1"
      class={['jump', { on: mask & KEY.JUMP }]}
      onpointerdown={(e) => press(e, KEY.JUMP)}
      onlostpointercapture={release}
    >
      <i style={pixels(UP, INKS)}></i>Jump
    </button>
  </div>
</div>

<style>
  .pad {
    /* everything grows with the room: --u is 1px in the smallest one */
    --u: clamp(1px, 0.333cqw, 1.7px);
    display: flex;
    justify-content: space-between;
    height: calc(120 * var(--u));
    padding: calc(8 * var(--u));
    background: var(--g-bg);
    color: var(--g-muted);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .walk,
  button {
    background: var(--g-panel);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    touch-action: none;
  }
  .walk {
    position: relative;
    width: calc(132 * var(--u));
  }
  .walk i {
    --px: calc(3 * var(--u));
    position: absolute;
    top: 50%;
    left: 22%;
    translate: -50% -50%;
  }
  .walk .right {
    left: 78%;
    rotate: 180deg;
  }
  .walk .down {
    --px: calc(2 * var(--u));
    top: 84%;
    left: 50%;
    rotate: -90deg;
  }
  .deeds {
    display: grid;
    grid-template: 1fr 1.1fr / calc(54 * var(--u)) calc(84 * var(--u));
    grid-template-areas: 'squall jump' 'flare jump';
    gap: calc(6 * var(--u));
  }
  .squall {
    grid-area: squall;
  }
  .flare {
    grid-area: flare;
  }
  .jump {
    grid-area: jump;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 0;
    font-size: var(--fs-label);
    font-weight: 600;
  }
  button i {
    --px: calc(2 * var(--u));
  }
  .jump i {
    --px: calc(4 * var(--u));
  }
  .on {
    color: var(--g-text);
  }
  button.on {
    background: var(--accent-soft);
    border-color: var(--g-accent);
  }

  /* over the lower corners of the picture */
  @container game (orientation: landscape) {
    .pad {
      --u: clamp(1px, 0.27cqh, 1.5px);
      position: absolute;
      inset: auto 0 0;
      z-index: 2;
      background: none;
      opacity: 0.6;
      pointer-events: none;
    }
    .walk,
    button {
      pointer-events: auto;
    }
  }
</style>
