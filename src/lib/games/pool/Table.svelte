<script lang="ts">
  import Ball from './Ball.svelte';
  import { CUSHIONS, LENGTH, POCKETS, R, WIDTH, type Ball as Body, reach } from './physics';
  import { HEAD } from './rules';
  import { pocketName } from './words';

  let {
    balls,
    tall,
    legal,
    cue,
    guide,
    hand,
    line,
    pockets,
    plane = $bindable(),
  }: {
    balls: Body[];
    /** it stands upright, turned to the right */
    tall: boolean;
    /** these get a ring */
    legal: number[];
    /** the stick: where it points at, its angle in degrees, how far it is drawn back, and what it does */
    cue?: { x: number; y: number; angle: number; back: number; does: 'aim' | 'turn' | 'hit' };
    guide?: ReturnType<typeof reach> & { dx: number; dy: number; good: boolean };
    /** the cue ball can be moved */
    hand: boolean;
    /** the line of the break */
    line: boolean;
    /** the pocket for the 8 has to be chosen */
    pockets?: { called: number; call?: (pocket: number) => void };
    /** its coordinates are those of the balls */
    plane?: SVGGElement;
  } = $props();

  const EDGE = 85;
  // the middle ones lie further out than the table reaches, so their holes are drawn a little nearer
  const HOLES = POCKETS.map(({ x, y }) =>
    x === LENGTH / 2 ? { x, y: y < 0 ? -34 : WIDTH + 34, r: 50 } : { x, y, r: 57 },
  );
  const turn = $derived(tall ? -90 : 0);
  const white = $derived(balls.find((b) => !b.id && b.pocket < 0));

  /** From the spot where the balls meet: where the one that is hit goes, and where the cue ball does. */
  const after = $derived.by(() => {
    const met = guide?.ball ? balls.find((b) => b.id === guide.ball) : undefined;
    if (!guide || !met) return;
    const nx = (met.x - guide.x) / (2 * R);
    const ny = (met.y - guide.y) / (2 * R);
    const full = guide.dx * nx + guide.dy * ny;
    // no further than its first cushion or ball
    const far = Math.min(R + 220 * full, reach(balls, met, nx, ny).far);
    return {
      hit: `M${met.x} ${met.y}l${nx * far} ${ny * far}`,
      cue: `M${guide.x} ${guide.y}l${(guide.dx - full * nx) * 160} ${(guide.dy - full * ny) * 160}`,
    };
  });
</script>

<svg
  viewBox={tall
    ? `${-WIDTH - EDGE} ${-EDGE} ${WIDTH + 2 * EDGE} ${LENGTH + 2 * EDGE}`
    : `${-EDGE} ${-EDGE} ${LENGTH + 2 * EDGE} ${WIDTH + 2 * EDGE}`}
>
  <defs>
    <radialGradient
      id="pool-cloth"
      gradientUnits="userSpaceOnUse"
      cx={LENGTH / 2}
      cy={WIDTH / 2}
      r={LENGTH * 0.62}
    >
      <stop offset="0" stop-color="#28525a" />
      <stop offset="1" stop-color="#16303a" />
    </radialGradient>
  </defs>
  <g bind:this={plane} transform="rotate({tall ? 90 : 0})">
    <g aria-hidden="true">
      <rect
        x={-EDGE}
        y={-EDGE}
        width={LENGTH + 2 * EDGE}
        height={WIDTH + 2 * EDGE}
        rx="60"
        fill="#242433"
      />
      <rect
        x={-EDGE + 4}
        y={-EDGE + 4}
        width={LENGTH + 2 * EDGE - 8}
        height={WIDTH + 2 * EDGE - 8}
        rx="56"
        fill="none"
        stroke="#4a4a63"
        stroke-width="5"
      />
      <rect
        x="-40"
        y="-40"
        width={LENGTH + 80}
        height={WIDTH + 80}
        rx="24"
        fill="url(#pool-cloth)"
      />
      {#each CUSHIONS as points, i (i)}
        <path d="M{points.join('L')}Z" fill="#356a70" />
        <path d="M{points[1]}L{points[2]}" stroke="#6fa3a4" stroke-width="5" />
      {/each}
      {#each [1, 2, 3, 5, 6, 7] as n (n)}
        <circle cx={(LENGTH * n) / 8} cy="-62" r="6" fill="#8f97ad" />
        <circle cx={(LENGTH * n) / 8} cy={WIDTH + 62} r="6" fill="#8f97ad" />
      {/each}
      {#each [1, 2, 3] as n (n)}
        <circle cx="-62" cy={(WIDTH * n) / 4} r="6" fill="#8f97ad" />
        <circle cx={LENGTH + 62} cy={(WIDTH * n) / 4} r="6" fill="#8f97ad" />
      {/each}
      <path
        d="M{HEAD} 0V{WIDTH}"
        stroke="#a9cbe0"
        stroke-width={line ? 5 : 3}
        stroke-dasharray={line ? '18 14' : undefined}
        opacity={line ? 0.7 : 0.18}
      />
      {#each HOLES as { x, y, r }, i (i)}
        <circle cx={x} cy={y} {r} fill="#05070b" stroke="#3a3a50" stroke-width="5" />
      {/each}
    </g>

    {#if pockets}
      {#each HOLES as { x, y, r }, i (i)}
        {const called = $derived(pockets.called === i)}
        <!-- a ring for each pocket that can be chosen, a full one with a dot for the one that was -->
        <g
          class={['pocket', { called }]}
          role="button"
          tabindex={pockets.call ? 0 : -1}
          aria-pressed={called}
          aria-disabled={!pockets.call}
          aria-label="Call the {pocketName(i, tall)} pocket"
          onclick={() => pockets.call?.(i)}
          onkeydown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            pockets.call?.(i);
          }}
        >
          <circle cx={x} cy={y} r="110" fill="transparent" />
          <circle class="ring" cx={x} cy={y} r={r - 7} />
          {#if called}<circle cx={x} cy={y} r="20" fill="#dcbf83" />{/if}
        </g>
      {/each}
    {/if}

    <g class="still" aria-hidden="true">
      {#if guide}
        <path class="way" d="M{white?.x} {white?.y}L{guide.x} {guide.y}" />
        {#if after && guide.good}
          <path class="way" d={after.hit} />
          <path class="way faint" d={after.cue} />
        {/if}
        <circle class="ghost" cx={guide.x} cy={guide.y} r={R - 2} />
        {#if guide.ball && !guide.good}
          <path class="wrong" d="M{guide.x - 14} {guide.y - 14}l28 28m0 -28l-28 28" />
        {/if}
      {/if}

      {#each balls as b (b.id)}
        <g transform="translate({b.x} {b.y})">
          <g class={['ball', { down: b.pocket >= 0 }]}>
            <circle cx={tall ? 10 : 7} cy={tall ? -7 : 10} r={R} fill="#050a0e" opacity="0.4" />
            <Ball n={b.id} {turn} />
            {#if legal.includes(b.id)}<circle class="legal" r={R + 6} />{/if}
            {#if hand && !b.id}<circle class="hand" r={R + 16} />{/if}
          </g>
        </g>
      {/each}

      {#if cue}
        <g transform="translate({cue.x} {cue.y})">
          <g class={['stick', cue.does]} style:rotate="{cue.angle}deg">
            <g class="slide" style:translate="{-R - 8 - cue.back}px 0">
              <path
                d="M-760 -13L-12 -6V6L-760 13Z"
                fill="#8c6b4a"
                stroke="#0a0d13"
                stroke-width="3"
              />
              <path d="M-760 -13L-470 -10.3V10.3L-760 13Z" fill="#2c2a3c" />
              <path d="M-40 -6.3L-12 -6V6L-40 6.3Z" fill="#e9e6dc" />
              <path d="M-12 -6H0V6H-12Z" fill="#6f9fc4" />
            </g>
          </g>
        </g>
      {/if}
    </g>
  </g>
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    user-select: none;
    -webkit-user-select: none;
  }
  .still {
    pointer-events: none;
  }
  .way {
    fill: none;
    stroke: #e2e6ee;
    stroke-width: 5;
    opacity: 0.75;
  }
  .faint {
    stroke-dasharray: 14 12;
    opacity: 0.6;
  }
  .ghost {
    fill: rgb(226 230 238 / 0.14);
    stroke: #e2e6ee;
    stroke-width: 4;
  }
  .wrong {
    stroke: #f0a3ab;
    stroke-width: 8;
  }
  .legal {
    fill: none;
    stroke: #a9cbe0;
    stroke-width: 4;
  }
  .hand {
    fill: none;
    stroke: #dcbf83;
    stroke-width: 6;
    stroke-dasharray: 16 11;
  }
  .pocket {
    cursor: pointer;
    outline: none;
  }
  .pocket[aria-disabled='true'] {
    pointer-events: none;
  }
  .ring {
    fill: none;
    stroke: #dcbf83;
    stroke-width: 6;
    stroke-dasharray: 16 11;
  }
  .called .ring {
    stroke-width: 10;
    stroke-dasharray: none;
  }
  .pocket:hover .ring {
    stroke-width: 12;
  }
  .pocket:focus-visible .ring {
    stroke: #a9cbe0;
    stroke-width: 18;
    stroke-dasharray: none;
  }
  .down {
    transform: scale(0.6);
    opacity: 0;
    transition:
      transform 0.18s ease-in,
      opacity 0.18s ease-in;
  }
  .turn {
    transition: rotate 0.6s var(--ease-out);
  }
  .hit {
    opacity: 0;
    transition: opacity 0.2s 0.15s;
  }
  .hit .slide {
    transition: translate 0.06s linear;
  }
  @media (prefers-reduced-motion: reduce) {
    .down,
    .turn,
    .hit,
    .hit .slide {
      transition: none;
    }
  }
</style>
