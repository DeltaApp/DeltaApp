<script lang="ts">
  import { shiftFrom } from './drive';
  import type { Engine } from './engines';

  let { engine, rpm, gear, speed, launching }: { engine: Engine; rpm: number; gear: number; speed: number; launching: boolean } = $props();

  /** the needle goes from lower left over the top to lower right */
  const SWEEP = 250;
  const end = $derived(Math.ceil((engine.red * 1.06) / 1000) * 1000);
  const turn = (at: number) => -SWEEP / 2 + SWEEP * Math.min(1, at / end);
  const point = (at: number, r: number) => {
    const a = (turn(at) * Math.PI) / 180;
    return `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
  };
  const arc = (from: number, to: number, r: number) => `M${point(from, r)}A${r} ${r} 0 ${turn(to) - turn(from) > 180 ? 1 : 0} 1 ${point(to, r)}`;
  const marks = $derived(Array.from({ length: end / 1000 + 1 }, (_, i) => i));
  const every = $derived(marks.length > 9 ? 2 : 1);
</script>

<svg viewBox="-50 -50 100 90" aria-hidden="true">
  <path class="track" d={arc(0, end, 43)} />
  <path class="over" d={arc(engine.red, end, 43)} />
  <!-- where to let go at the start: a wide band outside, and where to shift: a double line. Not by colour alone -->
  <path class={['launch', { lit: launching }]} d={arc(engine.launch[0], engine.launch[1], 47)} />
  <path class="shift" d="{arc(shiftFrom(engine), engine.red, 46)}{arc(shiftFrom(engine), engine.red, 48.5)}" />
  {#each marks as n (n)}
    <path class="mark" d="M{point(n * 1000, 41)}L{point(n * 1000, 36)}" />
    {#if n % every === 0}
      {const [x, y] = $derived(point(n * 1000, 29).split(' '))}
      <text class="number" {x} {y} dy="0.35em">{n}</text>
    {/if}
  {/each}
  <text class="gear" y="22">{gear || 'N'}</text>
  <text class="speed" y="34">{Math.round(speed * 3.6)} km/h</text>
  <g style:transform="rotate({turn(rpm)}deg)">
    <path class="needle" d="M-1.6 6L-0.7 -39H0.7L1.6 6Z" />
  </g>
  <circle class="hub" r="4" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    /* smaller rather than cut off where the frame is low */
    max-height: 100%;
    background: radial-gradient(closest-side, rgb(12 15 23 / 0.85) 70%, transparent);
    fill: none;
  }
  .track {
    stroke: var(--g-line);
    stroke-width: 2;
  }
  .over {
    stroke: var(--g-bad);
    stroke-width: 4;
  }
  .launch {
    stroke: var(--g-accent);
    stroke-width: 3;
    opacity: 0.35;
  }
  .launch.lit {
    opacity: 1;
  }
  .shift {
    stroke: var(--g-gold);
    stroke-width: 1;
  }
  .mark {
    stroke: var(--g-muted);
    stroke-width: 1.2;
  }
  text {
    fill: var(--g-text);
    font-variant-numeric: tabular-nums;
    text-anchor: middle;
  }
  .number {
    fill: var(--g-muted);
    font-size: 8.5px;
    font-weight: 600;
  }
  .gear {
    font-size: 15px;
    font-weight: 800;
  }
  .speed {
    font-size: 9.5px;
    font-weight: 600;
  }
  .needle {
    fill: #f4d9dc;
  }
  .hub {
    fill: var(--g-raised);
    stroke: var(--g-muted);
  }
</style>
