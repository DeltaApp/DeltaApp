<script lang="ts">
  import { Map as MapIcon, Pause } from '@lucide/svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { GameApi } from '../types';
  import { spriteClass } from './art';
  import Chart from './Chart.svelte';
  import { newWorld, step } from './engine';
  import Help from './Help.svelte';
  import Pad from './Pad.svelte';
  import { clock, isRun, newRun, readStore, type Run, type Settings } from './save';
  import Sheet from './Sheet.svelte';
  import Slots from './Slots.svelte';
  import { Sound, type SoundName } from './sound';
  import { Stage } from './stage';
  import { DT, KEY, type Happening, type What, type World } from './state';
  import { ENDING, GIFTS, LETTERS, OPENING } from './words';
  import { AREAS, completion, FINDS, roomById, TILE } from './world';

  let { api }: { api: GameApi } = $props();

  const KEYS: Record<string, number> = {
    ArrowLeft: KEY.LEFT,
    KeyA: KEY.LEFT,
    ArrowRight: KEY.RIGHT,
    KeyD: KEY.RIGHT,
    ArrowDown: KEY.DOWN,
    KeyS: KEY.DOWN,
    Space: KEY.JUMP,
    KeyZ: KEY.JUMP,
    KeyK: KEY.JUMP,
    KeyX: KEY.FLARE,
    KeyJ: KEY.FLARE,
    KeyC: KEY.SQUALL,
    KeyL: KEY.SQUALL,
    ShiftLeft: KEY.SQUALL,
    ShiftRight: KEY.SQUALL,
  };
  /** buttons of a gamepad, in the order of the standard layout */
  const BUTTONS: Record<number, number> = {
    0: KEY.JUMP,
    1: KEY.FLARE,
    2: KEY.FLARE,
    3: KEY.SQUALL,
    5: KEY.SQUALL,
    13: KEY.DOWN,
    14: KEY.LEFT,
    15: KEY.RIGHT,
  };
  /** and what they are in a menu */
  const MENU: Record<number, string> = {
    0: 'Enter',
    1: 'Escape',
    8: 'Escape',
    9: 'Escape',
    12: 'ArrowUp',
    13: 'ArrowDown',
    14: 'ArrowLeft',
    15: 'ArrowRight',
  };
  const NOISES: Partial<Record<What, SoundName>> = { hooks: 'ability', squallfound: 'ability' };
  const SILENT: What[] = ['room', 'spines'];
  const SQUALL_BY = {
    keys: 'Press C, L or Shift.',
    mouse: 'Turn the wheel.',
    touch: 'Press Squall.',
    pad: 'Press Y or RB.',
  };
  const START_BY = {
    keys: 'Arrows walk, Space jumps, X flares',
    mouse: 'Glim follows the pointer, left jumps, right flares',
    touch: 'Slide on the left to walk, jump and flare on the right',
    pad: 'Stick walks, A jumps, X flares',
  };
  const FLARE_BY = {
    keys: 'X or J flares.',
    mouse: 'The right button flares.',
    touch: 'Press Flare.',
    pad: 'X or B flares.',
  };
  const DROP_BY = {
    keys: 'Hold Down or S.',
    mouse: 'Point straight below Glim.',
    touch: 'Slide down on the left pad.',
    pad: 'Hold Down on the D-pad or the stick.',
  };
  /** Said on the first visit to a room that asks for it. */
  const HINTS: Record<string, () => [string, string]> = {
    ropewalk: () => ['A flare lights a beacon, and beacons open gates', FLARE_BY[by]],
    breakwater: () => ['You can drop through planks', DROP_BY[by]],
    cellar: () => ['A flare breaks cracked walls', FLARE_BY[by]],
    hold: () => ['A flare breaks cracked walls', FLARE_BY[by]],
  };

  const store = readStore(untrack(() => api.load()));
  let runs = $state.raw(store.runs);
  let settings = $state.raw(store.settings);
  let slot = 0;
  let run = $state.raw(newRun());
  let world = $state.raw(worldOf(untrack(() => runs.find(isRun)) ?? newRun()));

  let screen = $state<
    'title' | 'story' | 'play' | 'pause' | 'chart' | 'help' | 'letter' | 'gift' | 'end'
  >('title');
  /** where the chart and the help lead back to */
  let before: 'play' | 'pause' = 'play';
  let hud = $state.raw({ health: 0, max: 0, squall: false });
  let toast = $state.raw<{ text: string; small?: string }>();
  let toastFor = 0; // seconds
  let letter = $state('');
  let gift = $state<keyof typeof GIFTS>('flask');
  let by = $state<keyof typeof SQUALL_BY>('keys');
  /** the last thing that was held is a finger, or could be one */
  let fingers = $state(false);
  let ended = $state.raw<Run>();

  let root: HTMLElement;
  let box: HTMLElement;
  let stage: Stage | undefined;
  const sound = new Sound();

  const view = () => root.ownerDocument.defaultView!;

  // what is held, from everywhere at once
  const codes = new Set<string>();
  /** pressed since the last step: a tap shorter than a frame counts too */
  let tapped = 0;
  /** somebody plays with the keys, so only a click gives Glim to the mouse */
  let typing = false;
  let padKeys = 0;
  let mouse = 0;
  let pointer: { x: number; y: number } | undefined;
  /** a turn of the wheel is a key pressed for a few steps */
  let wheel = 0;
  let sticks = 0;
  let buttons: boolean[] = [];
  /** held since before the game went on, so it does not count: the key that closed a menu is no jump */
  let stale = 0;

  function letGo() {
    codes.clear();
    padKeys = mouse = wheel = tapped = 0;
    pointer = undefined;
  }

  function held(): number {
    // let go and pressed again since the last step: one step without it, or the rules would see a key that is still held
    const again = tapped & world.keys;
    let bits = padKeys | mouse | sticks | tapped;
    tapped = again;
    for (const code of codes) bits |= KEYS[code];
    bits &= ~again;
    if (wheel) {
      wheel--;
      bits |= KEY.SQUALL;
    }
    stale &= bits;
    bits &= ~stale;
    // never stale: a pointer from before is forgotten
    if (pointer && by === 'mouse' && stage) {
      const at = stage.where(world);
      const [dx, dy] = [pointer.x - at.x, pointer.y - at.y];
      // straight below Glim means down, a little beside it means stay
      if (Math.abs(dx) > at.unit * 12) bits |= dx < 0 ? KEY.LEFT : KEY.RIGHT;
      else if (dy > at.unit * 22) bits |= KEY.DOWN;
    }
    return bits;
  }

  /** The times and counts of a run are kept here, the rules only get its progress. */
  function worldOf({ played, falls, finished, helped, ...progress }: Run): World {
    return newWorld(progress, { grace: settings.grace, unhurt: settings.unhurt });
  }

  function persist() {
    run = { ...run, ...world.progress, played: Math.round(run.played) };
    runs = runs.with(slot, run);
    keep();
  }
  const keep = () =>
    api.save(
      { version: 1, runs, settings },
      runs.some((r) => isRun(r) && !r.finished),
    );

  function play(at: number) {
    const saved = runs[at];
    // a slot that can't be read is never played over
    if (saved && !isRun(saved)) return;
    slot = at;
    run = saved ?? newRun();
    world = worldOf(run);
    screen = saved ? 'play' : 'story';
    persist();
    if (screen === 'play') say(world.room.name, AREAS[world.room.area]);
  }

  function quit() {
    // the great lamp burns already: the end comes first
    if (world.over) return finish();
    persist();
    if (run.finished) api.record('found', completion(run), 'high');
    letGo();
    toast = undefined;
    sound.mood(null);
    screen = 'title';
  }

  function set(next: Settings) {
    settings = next;
    sound.on = next.sound;
    if (next.sound) sound.play('select');
    world.ease = { grace: next.grace, unhurt: next.unhurt };
    keep();
  }

  function say(text: string, small?: string) {
    toast = { text, small };
    toastFor = small || text.length > 30 ? 4 : 2.4;
  }

  /** What happened in a step: noises, words, and what has to be kept. */
  function happened(events: Happening[]) {
    const g = world.glim;
    stage!.happen(events, g);
    for (const e of events) {
      const far = Math.hypot(e.x - g.x, e.y - g.y);
      if (!SILENT.includes(e.what) && far < 280)
        sound.play(NOISES[e.what] ?? (e.what as SoundName), (e.x - g.x) / 200);
      switch (e.what) {
        case 'room':
          if (HINTS[world.room.id] && !run.rooms.includes(world.room.id)) {
            say(...HINTS[world.room.id]());
            toastFor = 7;
          } else say(world.room.name, AREAS[world.room.area]);
          sound.mood(world.room.area);
          persist();
          break;
        case 'moor':
          say('Your light is safe here');
          persist();
          break;
        case 'float':
          say('A glass float', `${world.progress.floats.length} of ${FINDS.float.length}`);
          persist();
          break;
        case 'letter':
          letter = e.id!;
          open('letter');
          break;
        case 'flask':
        case 'hooks':
        case 'squallfound':
          gift = e.what === 'squallfound' ? 'squall' : e.what;
          open('gift');
          break;
        case 'beacon':
        case 'gate':
        case 'crack':
        case 'tear':
          persist();
          break;
        case 'out':
          run.falls++;
          break;
        case 'keeper':
          run.finished ||= Math.max(1, Math.round(run.played));
          persist();
          // at once, as the game may be closed before the end is shown
          if (!run.helped) api.record('time', run.finished, 'low');
      }
    }
  }

  function open(what: typeof screen) {
    if (what === 'chart' || what === 'help') before = screen === 'pause' ? 'pause' : 'play';
    persist();
    letGo();
    screen = what;
  }

  async function goOn() {
    screen = 'play';
    stale = ~0;
    sound.mood(world.room.area);
    await tick();
    root.focus({ preventScroll: true });
  }
  /** from the chart or the help to where they were opened */
  const back = () => (before === 'pause' ? (screen = 'pause') : void goOn());

  function finish() {
    world.over = 0;
    ended = run;
    api.record('found', completion(run), 'high');
    sound.play('tide');
    open('end');
  }

  // ---------------------------------------------------------------------------------------------------- the loop

  let frame = 0;
  let last = 0;
  let rest = 0; // seconds that no step has used yet
  let walked = 0;

  function loop(now: number) {
    frame = view().requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    gamepad();
    if (screen !== 'play') return;
    run.played += dt * 1000;
    if (settings.speed < 1 || settings.unhurt || settings.grace) run.helped = true;
    rest += dt * settings.speed;
    while (rest >= DT && screen === 'play') {
      rest -= DT;
      const g = world.glim;
      step(world, held());
      walked = g.ground && Math.abs(g.vx) > 40 ? walked + Math.abs(g.vx) * DT : 15;
      if (walked > 22) {
        walked = 0;
        sound.play('step');
      }
      if (world.events.length) happened(world.events);
      if (world.over > 230) finish();
    }
    if (toast && (toastFor -= dt) <= 0) toast = undefined;
    draw(rest / DT, dt);
  }

  function draw(alpha = 1, dt = 0) {
    if (!stage) return;
    const { health, max } = world.glim;
    const { squall } = world.progress;
    if (health !== hud.health || max !== hud.max || squall !== hud.squall)
      hud = { health, max, squall };
    stage.draw(world, Math.min(1, alpha), dt);
  }

  let connected = $state(false);
  function gamepad() {
    const pad = connected
      ? view()
          .navigator.getGamepads()
          .find((p) => p?.connected)
      : undefined;
    sticks = 0;
    if (!pad) return;
    const now = pad.buttons.map((b) => b.pressed);
    // the stick is four more buttons for a menu
    const [x = 0, y = 0] = pad.axes;
    now[12] ||= y < -0.6;
    now[13] ||= y > 0.6;
    now[14] ||= x < -0.35;
    now[15] ||= x > 0.35;
    const fresh = now.map((on, i) => on && !buttons[i]);
    buttons = now;
    if (fresh.some(Boolean)) by = 'pad';
    // in a menu too: when a button closes it, the game goes on in this very frame and has to know that it is held
    now.forEach((on, i) => on && (sticks |= BUTTONS[i] ?? 0));
    if (screen === 'play') {
      if (fresh[9]) open('pause');
      else if (fresh[8]) open('chart');
      return;
    }
    const target = root.ownerDocument.activeElement;
    if (!target || !root.contains(target)) return;
    const Key = (view() as Window & typeof globalThis).KeyboardEvent;
    fresh.forEach(
      (on, i) =>
        on &&
        MENU[i] &&
        target.dispatchEvent(new Key('keydown', { key: MENU[i], bubbles: true, cancelable: true })),
    );
  }

  // ---------------------------------------------------------------------------------------------------- the player

  function onkeydown(e: KeyboardEvent) {
    // a Mac does not tell of keys let go while Cmd is down
    if (e.metaKey) codes.clear();
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // the key that opened a sheet closes it
    if (!e.repeat && screen === 'chart' && e.code === 'KeyM') return void back();
    if (!e.repeat && screen === 'pause' && e.code === 'KeyP') return void goOn();
    if (screen !== 'play' || e.target !== root) return;
    if (e.code === 'Escape' || e.code === 'KeyP') open('pause');
    else if (e.code === 'KeyM' || (e.code === 'Tab' && !e.shiftKey)) open('chart');
    else if (e.code in KEYS) {
      codes.add(e.code);
      if (!e.repeat) {
        tapped |= KEYS[e.code];
        stale &= ~KEYS[e.code]; // pressed just now, even if no step has come since the menu
      }
      by = 'keys';
      typing = true;
      // the pad goes away, and with it the news of a finger that leaves it
      padKeys = 0;
      fingers = false;
    } else return;
    e.preventDefault();
  }

  /** A key still held from the jump into a letter must not press the button that puts it back. */
  function hush(e: KeyboardEvent) {
    if (screen === 'play' || !e.repeat || (e.key !== ' ' && e.key !== 'Enter')) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onpointer(e: PointerEvent) {
    if (e.pointerType === 'touch' || screen !== 'play') return;
    const rect = box.getBoundingClientRect();
    pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (e.type === 'pointermove') {
      // a mouse that is only pushed aside does not take over from the keys
      if (!typing && Math.hypot(e.movementX, e.movementY) > 2) by = 'mouse';
    } else {
      by = 'mouse';
      typing = false;
      root.focus({ preventScroll: true });
      e.preventDefault();
    }
    const now =
      (e.buttons & 1 ? KEY.JUMP : 0) |
      (e.buttons & 2 ? KEY.FLARE : 0) |
      (e.buttons & 4 ? KEY.SQUALL : 0);
    tapped |= now & ~mouse;
    if (e.type === 'pointerdown') stale &= ~now;
    mouse = now;
  }

  function onwheel(e: WheelEvent) {
    if (screen !== 'play') return;
    e.preventDefault();
    if (!wheel) wheel = 4;
  }

  onMount(() => {
    stage = new Stage(box, prefersReducedMotion.current);
    fingers = view().matchMedia('(pointer: coarse)').matches;
    draw();
    return () => {
      if (screen !== 'title') persist();
      stage!.destroy();
      sound.close();
    };
  });

  $effect(() => {
    if (stage) stage.calm = prefersReducedMotion.current;
  });

  // a picture that stands still has to be told when its room changes, by the window it is in
  $effect(() => {
    void api.paused;
    const sizes = new (view() as Window & typeof globalThis).ResizeObserver(() => {
      if (api.paused || screen !== 'play') draw();
    });
    sizes.observe(box);
    return () => sizes.disconnect();
  });

  // runs while there is something to do, in the window the game is in at that time
  let left = 0;
  $effect(() => {
    const { paused } = api;
    const busy = screen === 'play' || connected;
    if (paused) {
      left = Date.now();
      untrack(() => {
        letGo();
        if (screen !== 'title') persist();
        sound.hush(true);
      });
      return;
    }
    const win = view();
    untrack(() => {
      sound.attach(win as Window & typeof globalThis);
      sound.on = settings.sound;
      sound.hush(false);
      // moved to another window it goes on, after a longer break it asks first
      if (left && Date.now() - left > 800 && screen === 'play') screen = 'pause';
      left = 0;
    });
    const plug = () => (connected = win.navigator.getGamepads().some(Boolean));
    plug();
    win.addEventListener('gamepadconnected', plug);
    win.addEventListener('gamepaddisconnected', plug);
    if (busy) {
      last = win.performance.now();
      frame = win.requestAnimationFrame(loop);
    }
    return () => {
      win.cancelAnimationFrame(frame);
      win.removeEventListener('gamepadconnected', plug);
      win.removeEventListener('gamepaddisconnected', plug);
    };
  });
</script>

<!-- the element that takes the keys of the running game; a sheet over it has its own -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={root}
  class={['ebb', { fingers }]}
  role="application"
  aria-label="The Long Ebb"
  tabindex={screen === 'play' ? 0 : -1}
  data-keys={screen === 'play' ? '' : undefined}
  {onkeydown}
  onkeydowncapture={hush}
  onkeyup={(e) => codes.delete(e.code)}
  onblur={letGo}
  onpointerdowncapture={(e) => e.pointerType === 'touch' && (fingers = true)}
>
  <div
    bind:this={box}
    class="scene"
    role="presentation"
    onpointerdown={onpointer}
    onpointermove={onpointer}
    onpointerup={onpointer}
    onpointerleave={() => ((pointer = undefined), (mouse = 0))}
    {onwheel}
    oncontextmenu={(e) => e.preventDefault()}
  ></div>

  {#if screen !== 'title'}
    <div class="hud" inert={screen !== 'play'}>
      <p class="flames">
        <span class="sr-only">{hud.health} of {hud.max} flames</span>
        {#each { length: hud.max }, i}
          <i class={spriteClass('flame', i < hud.health ? 'full' : 'empty')} aria-hidden="true"></i>
        {/each}
      </p>
      <button type="button" class="hud-btn" aria-label="Chart" onclick={() => open('chart')}
        ><MapIcon size={18} /></button
      >
      <button type="button" class="hud-btn" aria-label="Pause" onclick={() => open('pause')}
        ><Pause size={18} /></button
      >
    </div>
    <div class={['toast', { on: toast }]} role="status">
      {#if toast}
        <strong>{toast.text}</strong>
        {#if toast.small}<span class="tnum">{toast.small}</span>{/if}
      {/if}
    </div>
    {#if fingers}
      <div class="thumbs" inert={screen !== 'play'}>
        <Pad
          squall={hud.squall}
          onkeys={(mask) => {
            // a finger that leaves the pad under a sheet must not take the focus from it
            if (screen !== 'play') return;
            tapped |= mask & ~padKeys;
            padKeys = mask;
            by = 'touch';
            if (root.ownerDocument.activeElement !== root) root.focus({ preventScroll: true });
          }}
        />
      </div>
    {/if}
  {/if}

  {#if screen === 'title'}
    <div class="behind">
      <Slots
        {runs}
        {settings}
        best={{ time: api.best('time'), found: api.best('found') }}
        onplay={(at) => {
          play(at);
          void goOn();
        }}
        onnew={play}
        ondelete={(at) => {
          runs = runs.with(at, null);
          keep();
        }}
        onimport={(at, imported) => {
          runs = runs.with(at, imported);
          keep();
        }}
        onsettings={set}
      />
    </div>
  {:else if screen === 'story'}
    <Sheet title="How it began" bare>
      <div class="story">
        {#each OPENING as line, i (line)}<p style="--n: {i}">{line}</p>{/each}
        <button
          type="button"
          class="g-btn"
          data-first
          style="--n: {OPENING.length}"
          onclick={() => {
            void goOn();
            say(START_BY[fingers ? 'touch' : by], 'Pause shows every key');
            toastFor = 9;
          }}>Follow them</button
        >
      </div>
    </Sheet>
  {:else if screen === 'pause'}
    <Sheet title="Paused" onclose={goOn}>
      <div class="choices">
        <button type="button" class="btn-primary" data-first onclick={goOn}>Go on</button>
        <button type="button" class="g-btn" onclick={() => open('chart')}>Chart</button>
        <button type="button" class="g-btn" onclick={() => open('help')}
          >Sound, help and controls</button
        >
        <button
          type="button"
          class="g-btn"
          onclick={() => {
            if (world.over) return finish();
            world = newWorld(world.progress, world.ease);
            void goOn();
          }}>Back to the last mooring</button
        >
        <button type="button" class="g-btn" onclick={quit}>Save and leave</button>
      </div>
      <p class="tnum">
        {world.room.name}, {clock(run.played)}, {completion(world.progress)} % found
      </p>
      <p>Whatever you found stays yours. You go on from {roomById(world.progress.mooring).name}.</p>
    </Sheet>
  {:else if screen === 'chart'}
    <Chart
      progress={world.progress}
      here={{ room: world.room.id, x: world.glim.x / TILE, y: world.glim.y / TILE }}
      onclose={back}
    />
  {:else if screen === 'help'}
    <Help {settings} onsettings={set} onclose={back} />
  {:else if screen === 'letter'}
    <Sheet title="A letter in a bottle" onclose={goOn}>
      <p class="letter">{LETTERS[letter]}</p>
      <p class="tnum">{world.progress.letters.length} of {FINDS.letter.length} letters</p>
      <button type="button" class="g-btn" data-first onclick={goOn}>Put it back</button>
    </Sheet>
  {:else if screen === 'gift'}
    <Sheet title={GIFTS[gift].name} onclose={goOn}>
      <p class="letter">{GIFTS[gift].text}</p>
      {#if gift === 'hooks'}<p>
          Steer against a wall in the air to hold on to it. Jump to get off it, and up.
        </p>{/if}
      {#if gift === 'squall'}<p>
          {SQUALL_BY[by]} One gust, then you need ground or a wall for the next.
        </p>{/if}
      <button type="button" class="g-btn" data-first onclick={goOn}>Go on</button>
    </Sheet>
  {:else if screen === 'end' && ended}
    <div class={['tide', { calm: prefersReducedMotion.current }]} aria-hidden="true"></div>
    <Sheet title="The end" bare>
      <div class="story">
        {#each ENDING as line, i (line)}<p style="--n: {i * 1.6 + 1}">{line}</p>{/each}
        <p class="tnum sums" style="--n: 6">
          {clock(ended.finished)}, {completion(ended)} % found{ended.helped ? ', with help' : ''}
        </p>
        <div class="choices" style="--n: 7">
          <button type="button" class="g-btn" data-first onclick={quit}>To the title</button>
          <button type="button" class="g-btn" onclick={goOn}>Stay a while</button>
        </div>
      </div>
    </Sheet>
  {/if}
</div>

<style>
  .ebb {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #05070c;
    outline: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .ebb:focus-visible .scene::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    border: 1px solid var(--g-line);
    pointer-events: none;
  }
  .scene {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .fingers .scene {
    touch-action: none;
  }

  .hud {
    position: absolute;
    inset: 8px 8px auto;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 4px;
    pointer-events: none;
  }
  .flames {
    flex: 1;
    display: flex;
    gap: 1px;
    margin: 0;
    zoom: 2;
  }
  .hud-btn {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    background: rgb(12 15 23 / 0.6);
    color: var(--g-muted);
    border: 1px solid transparent;
    border-radius: var(--radius);
    pointer-events: auto;
  }
  .hud-btn:hover {
    color: var(--g-text);
    border-color: var(--g-line);
  }
  @media (pointer: coarse) {
    .hud-btn {
      width: 44px;
      height: 44px;
    }
  }

  .toast {
    position: absolute;
    top: 52px;
    left: 50%;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: max-content;
    max-width: calc(100% - 24px);
    padding: 6px 14px;
    border-radius: var(--radius);
    background: rgb(6 8 13 / 0.72);
    text-align: center;
    translate: -50% 0;
    opacity: 0;
    transition: opacity 0.4s;
    pointer-events: none;
  }
  .toast.on {
    opacity: 1;
  }
  .toast strong {
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  .toast span {
    color: var(--g-muted);
    font-size: var(--fs-label);
  }

  .thumbs {
    flex: none;
  }
  /* the scene stays in view, dimmed, behind the title */
  .behind {
    position: absolute;
    inset: 0;
    background: rgb(4 6 10 / 0.66);
  }

  .story {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    min-height: 100%;
    padding: 24px;
    background: rgb(3 5 9 / 0.78);
    text-align: center;
  }
  .story p {
    margin: 0;
    max-width: 34ch;
    font-size: var(--fs-h3);
    line-height: 1.5;
    text-wrap: balance;
  }
  .story > * {
    animation: come 1.1s calc(var(--n) * 0.7s) both;
  }
  .story .sums {
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .story .choices {
    width: min(240px, 100%);
  }
  @keyframes come {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .story > * {
      animation: none;
    }
    .toast {
      transition: none;
    }
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .letter {
    color: var(--g-text);
    font-size: var(--fs-h3);
    line-height: 1.5;
    text-wrap: pretty;
  }

  /* the sea comes back */
  .tide {
    position: absolute;
    inset: 0;
    z-index: 3;
    background: linear-gradient(#5f8fa6 0 2px, #1d3d50cc 2px, #0b1a26ee);
    animation: tide 9s cubic-bezier(0.3, 0, 0.4, 1) both;
  }
  .tide.calm {
    animation: none;
  }
  @keyframes tide {
    from {
      transform: translateY(100%);
    }
  }
</style>
