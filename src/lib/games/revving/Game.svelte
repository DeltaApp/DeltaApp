<script lang="ts">
  import { ChevronLeft, ChevronRight, Minus, Plus, Power, Volume2, VolumeX } from '@lucide/svelte';
  import { onMount, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { GameApi } from '../types';
  import Dial from './Dial.svelte';
  import { Drive, type Moment, type Verdict } from './drive';
  import { engineOf, engines } from './engines';
  import { readSave } from './save';
  import Scene from './Scene.svelte';
  import type { Sound } from './sound';

  let { api }: { api: GameApi } = $props();

  const KEYS: Record<string, 'gas' | 'brake' | 'clutch' | 'up' | 'down' | 'power' | 'sound'> = {
    ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', Space: 'clutch',
    ArrowRight: 'up', KeyD: 'up', ArrowLeft: 'down', KeyA: 'down', KeyE: 'power', KeyM: 'sound',
  };
  const TAP = 250; // ms: a shorter press keeps the brake or clutch down
  const SAY: Record<'launch' | 'shift', Record<Verdict, string>> = {
    launch: { early: 'Too few revs: a slow start.', perfect: 'A perfect start!', late: 'Too many revs: the wheels spin.' },
    shift: { early: 'Shifted early.', perfect: 'A perfect shift!', late: 'Shifted late, into the limiter.' },
  };
  const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

  const saved = readSave(untrack(() => api.load()));
  let manual = $state(saved.manual);
  let volume = $state(saved.volume);
  let wanted = $state(saved.sound);

  const drive = new Drive(engineOf(saved.engine), Date.now() >>> 0);
  drive.manual = saved.manual;
  /** what the model says, once per frame */
  const look = () => ({
    engine: drive.engine, state: drive.state, rpm: drive.rpm, gear: drive.gear, speed: drive.speed, rim: drive.rim,
    fire: drive.fire, held: drive.held,
  });
  let now = $state.raw(look());
  let way = $state(0);
  let rolled = $state(0);
  let bang = $state(0);
  let beat = $state(0);

  let gas = $state(0);
  let brake = $state(false);
  let clutch = $state(false);
  /** something moves or burns, so there are frames to draw */
  let awake = $state(false);

  let news = $state('');
  let newsLeft = 0; // seconds
  let time = $state<{ ms: number; fresh: boolean }>();
  /** perfect shifts in a row */
  let streak = $state(0);

  let root: HTMLElement;
  let sound = $state.raw<Sound>();
  let silent = $state(''); // why there is no sound

  const engine = $derived(now.engine);
  const pedals = $derived<('clutch' | 'brake')[]>(manual ? ['clutch', 'brake'] : ['brake']);
  const running = $derived(now.state !== 'off');
  const best = $derived(api.best(engine.id));
  const standing = $derived(now.speed < 0.2);
  const shaking = $derived(prefersReducedMotion.current || !now.rpm ? 0 : 0.4 + 0.6 * (now.rpm / engine.red));
  const hint = $derived(
    !running ? 'Start the engine, then play with the gas.'
    : !now.gear ? 'Rev it. Then go up a gear to drive.'
    : standing && now.held ? 'Gas until the needle is in the blue band, then let go.'
    : standing ? `Hold the ${manual ? 'clutch' : 'brake'} for a good start.`
    : manual ? 'Go up a gear when the needle is at the gold line.'
    : 'It shifts by itself. Keep the gas down.',
  );

  const keep = () => api.save({ engine: drive.engine.id, manual, sound: wanted, volume }, false);

  // ---- time -----------------------------------------------------------------------------------------------

  function endStreak() {
    if (streak) api.record('shifts', streak, 'high');
    streak = 0;
  }

  function tell(text: string) {
    news = text;
    newsLeft = 3;
  }

  function happened(m: Moment) {
    if (m.type === 'bang') bang = Math.max(bang, m.size);
    else if (m.type === 'refused') tell('Too fast for that gear.');
    else if (m.type === 'launch') tell(SAY.launch[m.verdict]);
    else if (m.type === 'shift') {
      if (m.verdict === 'perfect') streak++;
      else endStreak();
      tell(SAY.shift[m.verdict] + (streak > 1 ? ` ${streak} in a row.` : ''));
    } else if (m.type === 'hundred') {
      time = { ms: m.ms, fresh: api.record(drive.engine.id, m.ms, 'low') };
      tell(`0 to 100 km/h in ${seconds(m.ms)}${time.fresh ? ', a new best' : ''}${m.ms <= drive.engine.mark ? '. The mark is beaten!' : '.'}`);
    }
  }

  $effect(() => {
    if (!awake || api.paused) return;
    const view = root.ownerDocument.defaultView!;
    let last: number | undefined;
    let id = view.requestAnimationFrame(function frame(at) {
      const dt = Math.max(0, at - (last ?? at)) / 1000;
      last = at;
      drive.step(dt, { gas, brake: brake ? 1 : 0, clutch });
      if (drive.tape) sound?.send({ points: drive.tape.splice(0) });
      bang *= Math.exp(-dt / 0.06);
      for (const m of drive.moments.splice(0)) happened(m);
      if (newsLeft > 0 && (newsLeft -= dt) <= 0) news = '';
      way = (way + drive.speed * Math.min(dt, 0.1)) % 5280;
      rolled = (rolled + drive.rim * Math.min(dt, 0.1)) % 1000;
      beat++;
      now = look();
      if (drive.state === 'off' && !drive.rpm && !drive.speed && !news) awake = false;
      else id = view.requestAnimationFrame(frame);
    });
    return () => view.cancelAnimationFrame(id);
  });

  $effect(() => {
    if (!api.paused) return;
    untrack(() => {
      release();
      if (streak) api.record('shifts', streak, 'high');
      keep();
    });
  });

  // no work for the audio thread either while nothing can be heard
  const quiet = $derived(api.paused || !awake);
  $effect(() => sound?.rest(quiet));

  // ---- what the person does -------------------------------------------------------------------------------

  /** the finger or button on the gas, and the one on the brake or clutch */
  let foot: { id: number; y: number } | undefined;
  let press: { id: number; at: number; was: boolean } | undefined;

  function release() {
    foot = press = undefined;
    gas = 0;
    brake = clutch = false;
  }

  const loadSound = () =>
    void open().catch((e) => {
      console.error(e);
      wanted = false;
      silent = 'The sound could not be loaded. Check your connection and try again.';
    });
  async function open() {
    const { Sound } = await import('./sound');
    if (sound || !wanted || gone) return;
    const mine = (sound = new Sound());
    drive.tape = [];
    silent = '';
    try {
      await mine.open();
      // as it is now: all of this may have changed while it loaded
      mine.send({ engine: drive.engine.id, volume, on: wanted });
      mine.rest(quiet);
    } catch (e) {
      console.error(e);
      mine.close();
      if (sound !== mine) return;
      sound = undefined;
      drive.tape = undefined;
      wanted = false;
      silent = 'No sound here: this browser or device does not allow it.';
    }
  }
  let gone = false;
  onMount(() => () => {
    gone = true;
    sound?.close();
  });

  function toggleSound() {
    wanted = !wanted;
    sound?.send({ on: wanted });
    if (wanted && !sound) loadSound();
    keep();
  }

  function power() {
    if (drive.state === 'off') drive.start();
    else drive.stop();
    // browsers allow sound after a click only, so this is where it comes back on a later visit
    if (wanted && !sound) loadSound();
    awake = true;
  }

  function shift(by: 1 | -1) {
    if (drive.state === 'off') return;
    drive.shift(by);
    now = look();
  }

  function choose(by: number) {
    const i = engines.indexOf(drive.engine);
    endStreak();
    drive.swap(engines[(i + by + engines.length) % engines.length]);
    sound?.send({ engine: drive.engine.id });
    time = undefined;
    news = '';
    now = look();
    keep();
  }

  function setManual(on: boolean) {
    manual = drive.manual = on;
    brake = clutch = false;
    keep();
  }

  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let what = KEYS[e.code];
    // on a button Space presses it, on the slider the arrows move it
    if (!what || (e.code === 'Space' && e.target !== root) || (e.target as Element).matches('input')) return;
    e.preventDefault();
    if (what === 'clutch' && !manual) what = 'brake';
    if (what === 'gas') gas = 1;
    else if (what === 'brake') brake = true;
    else if (what === 'clutch') clutch = true;
    else if (e.repeat) return;
    else if (what === 'power') power();
    else if (what === 'sound') toggleSound();
    else shift(what === 'up' ? 1 : -1);
  }
  function keyUp(e: KeyboardEvent) {
    const what = KEYS[e.code];
    if (what === 'gas') gas = 0;
    else if (what === 'brake' || (what === 'clutch' && !manual)) brake = false;
    else if (what === 'clutch') clutch = false;
  }
  /** After a click with a mouse or a finger the keys are the engine's again, or Space would press that button once more. */
  function clicked(e: MouseEvent) {
    if (e.detail) root.focus({ preventScroll: true });
  }
  function blurred(e: FocusEvent) {
    if (!root.contains(e.relatedTarget as Node | null)) release();
  }

  // The gas: full where it is pressed, less the further it slides down. Slid up it lets the brake or clutch go, so that one
  // finger or a mouse can do a perfect start too.
  function gasDown(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    foot = { id: e.pointerId, y: e.clientY };
    gas = 1;
  }
  function gasMove(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (foot?.id !== e.pointerId) return;
    const down = (e.clientY - foot.y) / 60;
    gas = Math.min(1, Math.max(0.05, 1 - down));
    if (down < -0.4) brake = clutch = false;
  }
  function gasUp(e: PointerEvent) {
    if (foot?.id !== e.pointerId) return;
    foot = undefined;
    gas = 0;
  }

  /** The brake and the clutch: held as long as they are pressed. A short tap at a standstill keeps them down, another one lets go. */
  const set = (pedal: 'brake' | 'clutch', on: boolean) => void (pedal === 'brake' ? (brake = on) : (clutch = on));
  function pedalDown(e: PointerEvent & { currentTarget: HTMLElement }, pedal: 'brake' | 'clutch') {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, at: e.timeStamp, was: pedal === 'brake' ? brake : clutch };
    set(pedal, true);
  }
  function pedalUp(e: PointerEvent, pedal: 'brake' | 'clutch') {
    if (press?.id !== e.pointerId) return;
    set(pedal, e.type === 'pointerup' && e.timeStamp - press.at < TAP && standing && !press.was);
    press = undefined;
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="revving"
  role="application"
  aria-label="Revving. E starts the engine, up arrow gives gas, down arrow brakes, left and right change the gear, M switches the sound{manual ? ', Space is the clutch' : ''}."
  data-keys
  tabindex="0"
  bind:this={root}
  onkeydown={key}
  onkeyup={keyUp}
  onclick={clicked}
  onfocusout={blurred}
>
  <div class="choose">
    <button type="button" class="g-btn" aria-label="Previous engine" onclick={() => choose(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
    <div class="name">
      <h2>{engine.name}</h2>
      <p>{engine.about}</p>
    </div>
    <button type="button" class="g-btn" aria-label="Next engine" onclick={() => choose(1)}><ChevronRight size={18} aria-hidden="true" /></button>
    <button type="button" class="g-btn" aria-pressed={wanted} aria-label="Sound" title="Sound (M)" onclick={toggleSound}>
      {#if wanted}<Volume2 size={18} aria-hidden="true" />{:else}<VolumeX size={18} aria-hidden="true" />{/if}
    </button>
    {#if wanted}
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        aria-label="Volume"
        bind:value={volume}
        oninput={() => sound?.send({ volume })}
        onchange={keep}
      />
    {/if}
  </div>

  <div class="view">
    <Scene {engine} way={prefersReducedMotion.current ? 0 : way} {rolled} shake={shaking} fire={now.fire} {bang} {beat} spinning={now.rim - now.speed > 1} />
    <div class="dial">
      <Dial {engine} rpm={now.rpm} gear={now.gear} speed={now.speed} launching={now.held && standing && now.gear > 0} />
    </div>
    <p class="times tnum">
      <span>To beat {seconds(engine.mark)}</span>
      {#if best !== undefined}<span class="gold">Best {seconds(best)}</span>{/if}
      {#if time}<span>Last {seconds(time.ms)}</span>{/if}
    </p>
  </div>

  <p class={['line', { news }]}>{silent || news || hint}</p>
  <p class="sr-only" role="status">{silent || news}</p>

  <div class="row">
    <button type="button" class="g-btn" aria-pressed={running} title="Start or stop the engine (E)" onclick={power}>
      <Power size={18} aria-hidden="true" />{running ? 'Stop' : 'Start'}
    </button>
    <button type="button" class="g-btn" aria-label="Gear down" title="Gear down (←)" disabled={!running} onclick={() => shift(-1)}><Minus size={18} aria-hidden="true" /></button>
    <button type="button" class="g-btn" aria-label="Gear up" title="Gear up (→)" disabled={!running} onclick={() => shift(1)}><Plus size={18} aria-hidden="true" /></button>
    <button type="button" class="g-btn" aria-pressed={manual} title="Shift by hand, with a clutch" onclick={() => setManual(!manual)}>By hand</button>
  </div>
  <div class="row pedals">
    {#each pedals as pedal (pedal)}
      {const on = $derived(pedal === 'brake' ? brake : clutch)}
      <!-- a click without a pointer comes from the keyboard or a screen reader -->
      <button
        type="button"
        class="g-btn pedal"
        aria-pressed={on}
        title="Tap at a standstill to keep it down"
        onpointerdown={(e) => pedalDown(e, pedal)}
        onpointerup={(e) => pedalUp(e, pedal)}
        onpointercancel={(e) => pedalUp(e, pedal)}
        onclick={(e) => !e.detail && set(pedal, !on)}
      >
        {pedal === 'brake' ? 'Brake' : 'Clutch'}
      </button>
    {/each}
    <button
      type="button"
      class="g-btn pedal gas"
      aria-pressed={gas > 0}
      title="Slide down to ease off, slide up to let the brake or clutch go"
      style:--gas={gas}
      onpointerdown={gasDown}
      onpointermove={gasMove}
      onpointerup={gasUp}
      onpointercancel={gasUp}
      onclick={(e) => !e.detail && (gas = gas ? 0 : 1)}
    >
      <span>Gas</span>
    </button>
  </div>
</div>

<style>
  .revving {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto auto;
    gap: 6px;
    width: 100%;
    height: 100%;
    padding: 6px;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    outline: none;
  }
  .choose,
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: min(100%, 640px);
    margin: 0 auto;
  }
  .choose .g-btn {
    flex: none;
    width: 38px;
    padding: 0;
  }
  .name {
    flex: 1;
    min-width: 0;
    text-align: center;
  }
  .name h2 {
    margin: 0;
    font-size: var(--fs-h3);
    font-weight: 800;
    line-height: 1.2;
  }
  .name p {
    display: none;
    margin: 0;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  input {
    flex: 0 1 90px;
    min-width: 50px;
    height: 36px;
    margin: 0;
  }

  .view {
    position: relative;
    overflow: hidden;
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  .revving:focus-visible .view {
    outline: 2px solid var(--g-accent);
  }
  .dial {
    position: absolute;
    top: 6px;
    right: 6px;
    bottom: 6px;
    width: clamp(128px, min(44cqw, 40cqh), 320px);
  }
  .times {
    position: absolute;
    top: 6px;
    left: 10px;
    display: flex;
    flex-direction: column;
    margin: 0;
    color: var(--g-text);
    font-size: var(--fs-label);
    font-weight: 600;
    text-shadow: 0 0 3px var(--g-bg), 0 0 3px var(--g-bg);
  }
  .gold {
    color: var(--g-gold);
  }

  .line {
    min-height: 2.5em;
    display: grid;
    place-items: center;
    margin: 0;
    color: var(--g-muted);
    font-size: var(--fs-label);
    line-height: 1.25;
    text-align: center;
  }
  .line.news {
    color: var(--g-text);
    font-weight: 700;
  }
  .row .g-btn {
    flex: 1;
    white-space: nowrap;
  }
  .pedal {
    height: 52px;
    touch-action: none;
  }
  .row .gas {
    position: relative;
    flex: 2;
    overflow: hidden;
  }
  .gas::before {
    position: absolute;
    inset: 0;
    background: rgb(169 203 224 / 0.3);
    transform: scaleY(var(--gas));
    transform-origin: bottom;
    content: '';
  }
  .gas span {
    position: relative;
  }

  @container game (min-width: 480px) {
    .line {
      min-height: 1.5em;
    }
  }
  @container game (min-width: 480px) and (min-height: 480px) {
    .revving {
      gap: 10px;
      padding: 10px;
    }
    .name p {
      display: block;
    }
    .line {
      font-size: var(--fs-ui);
    }
    .pedal {
      height: 64px;
    }
  }
</style>
