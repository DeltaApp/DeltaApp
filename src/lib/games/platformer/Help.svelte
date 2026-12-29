<script lang="ts">
  import { SPEEDS, type Settings } from './save';
  import Sheet from './Sheet.svelte';

  let {
    settings,
    onsettings,
    onclose,
  }: { settings: Settings; onsettings: (settings: Settings) => void; onclose: () => void } =
    $props();

  const set = (change: Partial<Settings>) => onsettings({ ...settings, ...change });

  const CONTROLS = [
    {
      name: 'Keyboard',
      keys: [
        ['Walk', ['←', '→'], ['A', 'D']],
        ['Jump, hold it to jump higher', ['Space'], ['Z'], ['K']],
        ['Flare', ['X'], ['J']],
        ['Squall, once you have found it', ['C'], ['L'], ['Shift']],
        ['Drop through planks', ['↓'], ['S']],
        ['Chart', ['M'], ['Tab']],
        ['Pause', ['Esc'], ['P']],
      ],
    },
    {
      name: 'Mouse',
      keys: [
        ['Glim walks towards the pointer', ['Move']],
        ['Drop through planks', ['Point straight below Glim']],
        ['Jump', ['Left button']],
        ['Flare', ['Right button']],
        ['Squall', ['Wheel'], ['Middle button']],
      ],
    },
    {
      name: 'Touch',
      keys: [
        ['Walk', ['Slide on the left pad']],
        ['Drop through planks', ['Slide down on it']],
        ['Jump, flare and squall', ['Buttons on the right']],
      ],
    },
    {
      name: 'Gamepad',
      keys: [
        ['Walk', ['Stick'], ['D-pad']],
        ['Jump', ['A']],
        ['Flare', ['X'], ['B']],
        ['Squall', ['Y'], ['RB']],
        ['Pause', ['Start']],
        ['Chart', ['Select']],
      ],
    },
  ] as const;
</script>

<Sheet title="Sound, help and controls" {onclose} wide>
  <div class="halves">
    <div class="part">
      <section>
        <h3>Sound</h3>
        <label class="check"
          ><input
            type="checkbox"
            data-first
            checked={settings.sound}
            onchange={(e) => set({ sound: e.currentTarget.checked })}
          />Sound</label
        >
      </section>
      <section>
        <h3>Help</h3>
        <div class="line" role="group" aria-label="Speed of the game">
          <span class="name" aria-hidden="true">Speed</span>
          {#each SPEEDS as speed (speed)}
            <button
              type="button"
              class="g-btn tnum"
              aria-pressed={settings.speed === speed}
              onclick={() => set({ speed })}>{speed * 100} %</button
            >
          {/each}
        </div>
        <label class="check"
          ><input
            type="checkbox"
            checked={settings.unhurt}
            onchange={(e) => set({ unhurt: e.currentTarget.checked })}
          />Nothing can put your light out</label
        >
        <label class="check"
          ><input
            type="checkbox"
            checked={settings.grace}
            onchange={(e) => set({ grace: e.currentTarget.checked })}
          />More time to jump at a ledge</label
        >
        <p>
          Help is there to be used. A game that had some, even once, keeps its time out of the
          records. Everything else counts.
        </p>
      </section>
    </div>
    <section>
      <h3>Controls</h3>
      {#each CONTROLS as { name, keys } (name)}
        <h4>{name}</h4>
        <dl>
          {#each keys as [what, ...ways] (what)}
            <div>
              <dt>{what}</dt>
              <dd>
                {#each ways as way, i (i)}
                  {#if i}<span class="or">or</span>{/if}
                  {#each way as key (key)}<kbd>{key}</kbd>{/each}
                {/each}
              </dd>
            </div>
          {/each}
        </dl>
      {/each}
    </section>
  </div>
</Sheet>

<style>
  .halves {
    display: grid;
    gap: 20px;
  }
  section,
  .part {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .part {
    gap: 20px;
  }
  h3 {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 800;
  }
  h4 {
    margin: 8px 0 0;
    color: var(--g-muted);
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  h3 + h4 {
    margin-top: 0;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .name {
    margin-right: 6px;
    font-size: var(--fs-ui);
  }
  .check {
    min-height: 36px;
  }
  p {
    margin: 0;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  dl {
    margin: 0;
    font-size: var(--fs-ui);
  }
  dl div {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding: 6px 0;
    border-top: 1px solid var(--g-line);
  }
  dd {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: baseline;
    gap: 4px;
    margin: 0;
    text-align: right;
  }
  kbd {
    padding: 1px 6px;
    background: var(--g-raised);
    border: 1px solid var(--g-line);
    border-bottom-width: 2px;
    border-radius: var(--radius-sm);
    font-family: inherit;
    font-size: var(--fs-label);
    font-weight: 600;
    white-space: nowrap;
  }
  .or {
    color: var(--g-muted);
    font-size: var(--fs-label);
  }
  @media (pointer: coarse) {
    .check {
      min-height: 44px;
    }
  }
  @container game (min-width: 700px) {
    .halves {
      grid-template-columns: 1fr 1fr;
      gap: 32px;
    }
  }
</style>
