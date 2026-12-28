<script lang="ts">
  import { cart, engineArt, flame, rails, roof, wall, wheel } from './art';
  import type { Engine } from './engines';

  interface Props {
    engine: Engine;
    /** metres driven, for the walls that pass by, and how far the rims turned */
    way: number;
    rolled: number;
    /** 0 to 1: how hard it shakes, burns and spits */
    shake: number;
    fire: number;
    bang: number;
    /** counts the frames */
    beat: number;
    spinning: boolean;
  }
  let { engine, way, rolled, shake, fire, bang, beat, spinning }: Props = $props();

  const art = $derived(engineArt(engine));
</script>

<!-- the numbers are pixels of the models; --px says how big one is -->
<div
  class="cave"
  aria-hidden="true"
  style:--wall={wall}
  style:--roof={roof}
  style:--rails={rails}
  style:--way={way}
>
  <div class="wall"></div>
  <div class="roof"></div>
  <div class="glow" style:opacity={0.25 + 0.75 * fire}></div>
  <div class="rails"></div>
  <div class="cart">
    {#if bang > 0.05}
      <div
        class="flame"
        style:background-image={flame}
        style:scale="{0.5 + bang}
        {0.6 + 0.6 * bang}"
      ></div>
    {/if}
    <div
      class="engine"
      style:background-image={art}
      style:translate="0 calc(var(--px) * {(beat % 2 ? 0.7 : -0.1) * shake})"
    ></div>
    <div class="body" style:background-image={cart}></div>
    <div class="wheel back" style:background-image={wheel} style:rotate="{rolled * 180}deg"></div>
    <div class="wheel front" style:background-image={wheel} style:rotate="{rolled * 180}deg"></div>
    {#if spinning}<div class="sparks"><i></i><i></i><i></i><i></i></div>{/if}
  </div>
</div>

<style>
  .cave {
    --px: clamp(2px, min(100cqw / 120, 100cqh / 90), 6px);
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: linear-gradient(#0a0d15, #121929 70%, #0c0f17);
  }
  @supports (width: round(1.5px, 1px)) {
    .cave {
      --px: round(clamp(2px, min(100cqw / 120, 100cqh / 90), 6px), 1px);
    }
  }
  .wall,
  .roof,
  .rails {
    position: absolute;
    right: 0;
    left: 0;
    background-repeat: repeat-x;
  }
  .wall {
    bottom: calc(6 * var(--px));
    height: calc(48 * var(--px));
    background-image: var(--wall);
    background-position-x: calc(var(--way) * var(--px) * -4);
    background-size: calc(96 * var(--px)) 100%;
  }
  .roof {
    top: 0;
    height: calc(24 * var(--px));
    background-image: var(--roof);
    background-position-x: calc(var(--way) * var(--px) * -9);
    background-size: calc(48 * var(--px)) 100%;
  }
  .rails {
    bottom: calc(4 * var(--px));
    height: calc(4 * var(--px));
    background-image: var(--rails);
    background-position-x: calc(var(--way) * var(--px) * -22);
    background-size: calc(12 * var(--px)) 100%;
  }
  .rails::after {
    position: absolute;
    top: 100%;
    width: 100%;
    height: calc(4 * var(--px));
    background: #0b0e16;
    content: '';
  }
  .cart {
    position: absolute;
    bottom: calc(8 * var(--px));
    left: max(calc(8 * var(--px)), 32cqw - 24 * var(--px));
    width: calc(48 * var(--px));
    height: calc(32 * var(--px));
  }
  .cart > div {
    position: absolute;
    background-repeat: no-repeat;
    background-size: 100% 100%;
  }
  .glow {
    position: absolute;
    bottom: calc(-10 * var(--px));
    left: calc(max(8 * var(--px), 32cqw - 24 * var(--px)) - 22 * var(--px));
    width: calc(92 * var(--px));
    height: calc(80 * var(--px));
    background: radial-gradient(closest-side, rgb(224 168 120 / 0.28), transparent);
  }
  .engine {
    bottom: calc(10 * var(--px));
    left: calc(4 * var(--px));
    width: calc(40 * var(--px));
    height: calc(20 * var(--px));
  }
  .cart > .body {
    bottom: calc(5 * var(--px));
    width: 100%;
    height: calc(6 * var(--px));
  }
  .wheel {
    bottom: 0;
    width: calc(8 * var(--px));
    height: calc(8 * var(--px));
  }
  .back {
    left: calc(5 * var(--px));
  }
  .front {
    right: calc(5 * var(--px));
  }
  .flame {
    bottom: calc(12.5 * var(--px));
    left: calc(-6 * var(--px));
    width: calc(10 * var(--px));
    height: calc(5 * var(--px));
    transform-origin: 100% 50%;
  }
  .sparks {
    bottom: 0;
    left: calc(4 * var(--px));
  }
  .sparks i {
    position: absolute;
    bottom: 0;
    width: var(--px);
    height: var(--px);
    background: var(--g-gold);
    animation: spark 0.3s linear infinite;
  }
  .sparks i:nth-child(2) {
    animation-delay: -0.1s;
  }
  .sparks i:nth-child(3) {
    animation-delay: -0.17s;
  }
  .sparks i:nth-child(4) {
    animation-delay: -0.24s;
  }
  @keyframes spark {
    to {
      transform: translate(calc(-14 * var(--px)), calc(-7 * var(--px)));
      opacity: 0;
    }
  }
</style>
