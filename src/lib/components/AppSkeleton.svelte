<script lang="ts">
  import { onMount } from 'svelte';

  /** `pane`: only the chat area (used over the view while switching channels; the real rail and top bar stay). */
  let { pane = false }: { pane?: boolean } = $props();

  // [name bar %, [line bar %...], redacted line?]
  const rows: [number, number[], boolean?][] = [
    [14, [62]],
    [10, [78, 41]],
    [16, [54], true],
    [12, [70, 33]],
    [9, [48]],
    [15, [66, 22]],
  ];

  let slow = $state(false);
  let taps = $state(0);
  let tilt = $state(false);

  onMount(() => {
    // a quiet hint only if loading drags on
    const t = setTimeout(() => (slow = true), 6000);
    return () => clearTimeout(t);
  });

  // easter egg: five taps on the mark and it takes a lap
  function tap() {
    taps += 1;
    if (taps >= 5) {
      taps = 0;
      tilt = true;
      setTimeout(() => (tilt = false), 900);
    }
  }
</script>

<div class={['sk', { pane }]} role="status" aria-live="polite">
  <span class="sr-only">Loading Delta</span>

  {#if !pane}
    <div class="sk-servers" aria-hidden="true">
      <button
        type="button"
        class={['sk-mark', { tilt }]}
        tabindex="-1"
        onclick={tap}
        aria-hidden="true"
      >
        <img src="/delta.svg" alt="" width="26" height="26" draggable="false" />
      </button>
      {#each [0, 1, 2] as i (i)}
        <span class="sk-avatar lg" style="--i: {i}"></span>
      {/each}
    </div>
    <aside class="sk-rail" aria-hidden="true">
      <div class="sk-rail-head">
        <span class="bar" style="width: 46%"></span>
      </div>
      <div class="sk-chans">
        {#each [52, 68, 44, 58] as w, i (i)}
          <span class={['bar', 'sk-chan', { on: i === 0 }]} style="width: {w}%"></span>
        {/each}
      </div>
      <div class="sk-account">
        <span class="sk-avatar sm"></span>
        <span class="bar" style="width: 34%"></span>
      </div>
    </aside>
  {/if}

  <div class="sk-main" aria-hidden="true">
    {#if !pane}
      <div class="sk-bar">
        <span class="bar" style="width: 96px"></span>
        <span class="bar faint" style="width: 64px"></span>
      </div>
    {/if}

    <div class="sk-log">
      {#each rows as [name, lines, redacted], i (i)}
        <div class="sk-row" style="--i: {i}">
          <span class="sk-avatar"></span>
          <div class="sk-body">
            <span class="bar" style="width: {name}%; max-width: 140px"></span>
            {#each lines as w, j (j)}
              <span class={['bar', 'line', { redact: redacted && j === 0 }]} style="width: {w}%"
              ></span>
            {/each}
          </div>
        </div>
      {/each}
    </div>

    <div class="sk-composer">
      <span class="sk-tool"></span>
      <span class="sk-input"><span class="bar faint" style="width: 120px"></span></span>
    </div>
  </div>

  {#if slow && !pane}
    <p class="sk-slow">Still loading. If this keeps up, check your connection or the server.</p>
  {/if}
</div>

<style>
  .sk.pane {
    min-height: 0;
    height: 100%;
  }
  .sk {
    position: relative;
    display: flex;
    width: 100%;
    min-height: 100dvh;
    background: var(--background-color);
  }

  /* every placeholder shares one soft pulse: the only motion here */
  .bar,
  .sk-avatar,
  .sk-tool,
  .sk-input {
    animation: sk-pulse 1.8s ease-in-out infinite;
    animation-delay: calc(var(--i, 0) * 120ms);
  }
  @keyframes sk-pulse {
    50% {
      opacity: 0.5;
    }
  }

  .bar {
    display: block;
    height: 12px;
    background: var(--background-hover);
    border-radius: var(--radius-sm);
  }
  .bar.faint {
    opacity: 0.6;
  }

  .sk-servers {
    display: none;
    flex-direction: column;
    align-items: center;
    flex: none;
    gap: 8px;
    width: var(--servers-w);
    padding: 10px 0;
    background: var(
      --servers-ground,
      color-mix(in oklab, var(--background-color) var(--servers-shade), black)
    );
  }
  .sk-rail {
    display: none;
    flex-direction: column;
    flex: none;
    width: var(--rail-w);
    background: var(--higher-color);
    border-right: 1px solid var(--rule);
  }
  @media (min-width: 701px) {
    .sk-servers {
      display: flex;
    }
  }
  @media (min-width: 760px) {
    .sk-rail {
      display: flex;
    }
  }
  .sk-rail-head {
    display: flex;
    align-items: center;
    gap: 10px;
    height: var(--bar-h);
    padding: 0 12px;
    border-bottom: 1px solid var(--rule);
  }
  .sk-mark {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    background: #14151a;
    border: 0;
    border-radius: var(--radius-lg);
  }
  .sk-mark.tilt {
    animation: sk-lap 0.9s var(--ease-out);
  }
  @keyframes sk-lap {
    to {
      transform: rotate(360deg);
    }
  }
  .sk-chans {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1;
    padding: 18px 16px;
  }
  .sk-chan.on {
    background: color-mix(in oklab, var(--accent) 35%, var(--background-hover));
  }
  .sk-account {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 52px;
    padding: 0 12px;
    border-top: 1px solid var(--rule);
  }

  .sk-main {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .sk-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    height: var(--bar-h);
    padding: 0 16px;
    background: var(--higher-color);
    border-bottom: 1px solid var(--rule);
  }
  .sk-log {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 18px;
    padding: 16px;
    overflow: hidden;
  }
  .sk-row {
    display: flex;
    gap: 12px;
  }
  .sk-avatar {
    flex: none;
    width: 36px;
    height: 36px;
    background: var(--background-hover);
    border-radius: 10px;
    animation-delay: calc(var(--i, 0) * 120ms);
  }
  .sk-avatar.sm {
    width: 28px;
    height: 28px;
  }
  .sk-avatar.lg {
    width: 44px;
    height: 44px;
    border-radius: var(--radius-lg);
  }
  .sk-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
    min-width: 0;
    padding-top: 4px;
  }
  .sk-body .bar.line {
    max-width: 520px;
  }

  /* easter egg: the redaction bar keeps its secret unless you hover it */
  .redact {
    position: relative;
    background: var(--other-background);
    opacity: 0.85;
    animation: none;
  }
  .redact:hover::after {
    content: '[nothing to see here]';
    position: absolute;
    inset: -2px auto auto 6px;
    color: var(--background-color);
    font: 700 var(--fs-label) / 16px var(--font-mono);
    white-space: nowrap;
  }

  .sk-composer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: var(--higher-color);
    border-top: 1px solid var(--rule);
  }
  .sk-tool {
    width: 36px;
    height: 36px;
    background: var(--background-hover);
    border-radius: var(--radius);
  }
  .sk-input {
    flex: 1;
    display: flex;
    align-items: center;
    height: 44px;
    padding: 0 14px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }

  .sk-slow {
    position: absolute;
    inset: auto 16px 76px auto;
    max-width: 280px;
    margin: 0;
    padding: 8px 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--muted);
    font-size: var(--fs-ui);
    animation: enter 0.2s var(--ease-out);
    --tw-enter-translate-y: 6px;
  }
</style>
