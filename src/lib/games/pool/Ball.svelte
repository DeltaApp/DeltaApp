<script lang="ts">
  import { R } from './physics';

  /** Drawn around (0, 0), as large as on the table. `turn`: what keeps its number upright. `plain`: too small for one. */
  let { n, turn = 0, plain = false }: { n: number; turn?: number; plain?: boolean } = $props();

  const COLOURS = [
    '#d8ad45',
    '#4674bd',
    '#c4504d',
    '#7a5fae',
    '#cf7c3c',
    '#3d8c66',
    '#8a3f4c',
    '#12141b',
  ];
  const colour = $derived(n ? COLOURS[(n - 1) % 8] : '#e9e6dc');
  const BAND = R * 0.56;
  const EDGE = Math.sqrt(R * R - BAND * BAND);
</script>

<g transform="rotate({turn})">
  <circle r={R} fill={n > 8 ? '#e9e6dc' : colour} />
  {#if n > 8}
    <!-- stripes are told from solids by their shape, not only by their colour -->
    <path
      d="M{-EDGE} {-BAND}H{EDGE}A{R} {R} 0 0 1 {EDGE} {BAND}H{-EDGE}A{R} {R} 0 0 1 {-EDGE} {-BAND}Z"
      fill={colour}
    />
  {/if}
  {#if n && !plain}
    <!-- the 8 keeps it: black alone hardly shows on the dark ground -->
    <g class={{ number: n !== 8 }}>
      <circle r={R * 0.5} fill="#e9e6dc" />
      <text y={R * 0.24} text-anchor="middle" font-size={R * 0.7} font-weight="800" fill="#12141b"
        >{n}</text
      >
    </g>
  {/if}
  <!-- light from above on the left -->
  <ellipse
    cx={-R * 0.38}
    cy={-R * 0.52}
    rx={R * 0.26}
    ry={R * 0.15}
    transform="rotate(-34 {-R * 0.38} {-R * 0.52})"
    fill="#fff"
    opacity="0.55"
  />
  <circle r={R - 1.5} fill="none" stroke="#05070c" stroke-width="3" opacity="0.45" />
</g>

<style>
  /* on the smallest screens a number is a blot, and the colour and the stripe show better without it */
  @container game (max-width: 379px) {
    .number {
      display: none;
    }
  }
</style>
