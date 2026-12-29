<script lang="ts">
  import { ChevronLeft, ChevronRight, Menu } from '@lucide/svelte';
  import { onDestroy, untrack } from 'svelte';
  import type { GameApi } from '../types';
  import Ball from './Ball.svelte';
  import { think, type Plan } from './bot';
  import {
    R,
    STEP,
    newLog,
    play,
    reach,
    step,
    strike,
    type Ball as Body,
    type Log,
    type Shot,
  } from './physics';
  import {
    groupOf,
    judge,
    kind,
    lay,
    place,
    rack,
    targets,
    type Frame,
    type Verdict,
    type Who,
  } from './rules';
  import { MOST, RIVALS, readSave, type Rival } from './save';
  import Spin from './Spin.svelte';
  import Table from './Table.svelte';
  import { left, nameOf, pointing, task, tell } from './words';

  let { api }: { api: GameApi } = $props();

  const RIVAL_NAMES: Record<Rival, string> = {
    easy: 'Easy bot',
    medium: 'Medium bot',
    hard: 'Hard bot',
    friend: 'Someone here',
  };
  const DEGREE = Math.PI / 180;

  const saved = readSave(untrack(() => api.load()));
  let rival = $state(saved.rival);
  let call = $state(saved.call);
  let row = $state(saved.row);
  let game = $state.raw(saved.game);
  let menu = $state(true);

  /** aim: a person's turn. think: the bot looks for a shot. show: it points its cue. roll: the balls move. */
  let phase = $state<'aim' | 'think' | 'show' | 'roll'>('aim');
  let aim = $state(0); // radians
  let power = $state(50); // percent
  let side = $state(0);
  let top = $state(0);
  let called = $state(-1);
  let said = $state('');
  let plan: Plan | undefined;

  /** The shot on the screen. Its result is known and kept from the start: closing the game takes nothing back. */
  let roll: { balls: Body[]; log: Log; before: Frame; verdict: Verdict } | undefined;
  let moving = $state.raw<Body[]>([]);
  let old = $state.raw<Frame>(); // the game before it, so that nothing is given away while the balls roll

  let root: HTMLElement;
  let area: HTMLElement;
  let plane = $state<SVGGElement>();
  let tall = $state(false);

  const friend = $derived(game?.rival === 'friend');
  const seen = $derived(old ?? game?.frame ?? rack(1, 0, false));
  const over = $derived(!old && game?.frame.stage === 'over');
  const mine = $derived(phase === 'aim' && !!game && !over && !menu);
  const legal = $derived(targets(seen));
  const calling = $derived(seen.call && seen.stage === 'play' && legal[0] === 8);
  const balls = $derived(old ? moving : lay(seen).filter((b) => b.pocket < 0));
  const cue = $derived(seen.balls[0]!);
  const way = $derived({ dx: Math.cos(aim), dy: Math.sin(aim) });
  const guide = $derived.by(() => {
    if (!game || over || phase === 'roll' || phase === 'think') return;
    const spot = reach(balls, balls[0], way.dx, way.dy);
    const met = balls.find((b) => b.id && b.id === spot.ball);
    // where the ball goes that is hit
    const into = met ? reach(balls, met, met.x - spot.x, met.y - spot.y).pocket : spot.pocket;
    return { ...spot, ...way, into, good: legal.includes(spot.ball) };
  });

  const keep = () =>
    api.save(
      { rival, call, row, game: game?.frame.stage === 'over' ? undefined : game },
      !!game && game.frame.stage !== 'over',
    );

  /** Points the cue at the nearest ball the player may hit, and hands the turn to whoever has it. */
  function next() {
    if (!game || game.frame.stage === 'over') return;
    const { frame } = game;
    const [x, y] = frame.balls[0]!;
    const [near] = targets(frame)
      .map((n) => ({ dx: frame.balls[n]![0] - x, dy: frame.balls[n]![1] - y }))
      .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    aim = Math.atan2(near.dy, near.dx);
    side = top = 0;
    called = -1;
    plan = undefined;
    // every shot starts from the same power, not from what the bot or a break had
    power = frame.stage === 'break' ? 95 : 50;
    phase = game.rival !== 'friend' && frame.turn ? 'think' : 'aim';
    if (phase === 'aim') said = `${said} ${task(frame)}.`.trim();
  }

  function start() {
    // whoever lost the last game breaks
    const first: Who = game?.frame.winner === 0 ? 1 : 0;
    game = { rival, frame: rack(crypto.getRandomValues(new Uint32Array(1))[0], first, call) };
    menu = false;
    said = `${nameOf(first, rival === 'friend')} ${first || rival === 'friend' ? 'breaks' : 'break'}.`;
    next();
    keep();
    root.focus({ preventScroll: true });
  }

  // the button that did it is gone or switched off then, and the keys would go nowhere
  function setMenu(open: boolean) {
    menu = open;
    root.focus({ preventScroll: true });
  }

  function giveUp() {
    if (game && game.rival !== 'friend' && game.frame.stage === 'play') row[game.rival] = 0;
    roll = old = game = undefined;
    said = '';
    keep();
    root.focus({ preventScroll: true });
  }

  function shoot(shot: Shot, pocket: number) {
    if (!game) return;
    const before = game.frame;
    const end = lay(before);
    const verdict = judge(before, end, play(end, shot), pocket);
    game = { ...game, frame: verdict.frame };
    if (verdict.end && game.rival !== 'friend') {
      row[game.rival] = verdict.frame.winner === 0 ? Math.min(row[game.rival] + 1, MOST) : 0;
      if (row[game.rival]) api.record(game.rival, row[game.rival], 'high');
    }
    keep();
    roll = { balls: lay(before), log: newLog(), before, verdict };
    strike(roll.balls[0], shot);
    old = before;
    draw();
    said = '';
    phase = 'roll';
  }

  function draw() {
    moving = roll!.balls.filter((b) => roll!.before.balls[b.id]).map((b) => ({ ...b }));
  }

  function land() {
    const { verdict, before } = roll!;
    said = tell(verdict, before, friend);
    roll = old = undefined;
    next();
  }

  function mineNow() {
    if (!mine || (calling && called < 0)) return;
    shoot({ ...way, power: power / 100, side, top }, called);
    // the button can't keep the focus while it is switched off
    root.focus({ preventScroll: true });
  }

  $effect(() => {
    if (phase !== 'roll' || api.paused || menu) return;
    const view = root.ownerDocument.defaultView!;
    let last: number | undefined;
    let due = 0;
    let id = view.requestAnimationFrame(function frame(now) {
      // after a hang it goes on from where it was
      due += Math.min(now - (last ?? now), 100) / 1000;
      last = now;
      let rolling = true;
      for (; rolling && due >= STEP; due -= STEP) rolling = step(roll!.balls, roll!.log);
      if (!rolling) return land();
      draw();
      id = view.requestAnimationFrame(frame);
    });
    return () => view.cancelAnimationFrame(id);
  });

  $effect(() => {
    if (phase !== 'think' || api.paused || menu || !game || game.rival === 'friend') return;
    const view = root.ownerDocument.defaultView!;
    const thoughts = think(game.frame, game.rival);
    let id = view.setTimeout(function slice() {
      const stop = performance.now() + 4;
      let thought = thoughts.next();
      while (!thought.done && performance.now() < stop) thought = thoughts.next();
      if (!thought.done) return void (id = view.setTimeout(slice));
      show(thought.value);
    }, 400);
    return () => view.clearTimeout(id);
  });

  function show(found: Plan) {
    const { frame } = game!;
    plan = found;
    game = { ...game!, frame: { ...frame, balls: [found.at, ...frame.balls.slice(1)] } };
    // the short way round
    const by = Math.atan2(found.shot.dy, found.shot.dx) - aim;
    aim += Math.atan2(Math.sin(by), Math.cos(by));
    power = Math.round(found.shot.power * 100);
    called = calling ? found.pocket : -1;
    phase = 'show';
  }

  $effect(() => {
    if (phase !== 'show' || api.paused || menu) return;
    const view = root.ownerDocument.defaultView!;
    const id = view.setTimeout(() => shoot(plan!.shot, plan!.pocket), 1000);
    return () => view.clearTimeout(id);
  });

  $effect(() => {
    if (api.paused) return;
    // the table stands upright where that makes it larger
    const seer = new (root.ownerDocument.defaultView as typeof globalThis & Window).ResizeObserver(
      ([{ contentRect: r }]) => (tall = r.height > r.width),
    );
    seer.observe(area);
    return () => seer.disconnect();
  });

  $effect(() => {
    if (!api.paused) return;
    untrack(keep);
    // moved to another window in the middle of a drag, its end never arrives
    grab = undefined;
  });
  onDestroy(keep);
  next();

  // ---- controls ---------------------------------------------------------------------------------------------

  function move(x: number, y: number) {
    const at = game && place(game.frame, x, y);
    if (at)
      game = { ...game!, frame: { ...game!.frame, balls: [at, ...game!.frame.balls.slice(1)] } };
  }

  /** what the pointer does: `carry` the cue ball, point the cue `at` something, or `turn` it, as a finger hides what it is on */
  let grab:
    | {
        id: number;
        does: 'carry' | 'at' | 'turn';
        x: number;
        y: number;
        angle: number;
        moved: boolean;
      }
    | undefined;

  function point(e: PointerEvent) {
    const m = plane!.getScreenCTM()!.inverse();
    return {
      x: m.a * e.clientX + m.c * e.clientY + m.e,
      y: m.b * e.clientX + m.d * e.clientY + m.f,
      /** how much of the table one pixel is */
      px: Math.hypot(m.a, m.b),
    };
  }
  function down(e: PointerEvent) {
    if (!mine || e.button || grab || (e.target as Element).closest('[role=button]')) return;
    const { x, y, px } = point(e);
    const angle = Math.atan2(y - cue[1], x - cue[0]);
    const far = Math.hypot(x - cue[0], y - cue[1]);
    const near = far < 3 * R;
    const mouse = e.pointerType === 'mouse';
    // a finger needs 44 pixels to take the ball, however small the table is
    const carry = seen.hand && (near || (!mouse && far < 22 * px));
    const does = carry ? 'carry' : mouse ? 'at' : 'turn';
    // a tap on the cue ball itself points nowhere
    grab = { id: e.pointerId, does, x: e.clientX, y: e.clientY, angle, moved: near };
    area.setPointerCapture(e.pointerId);
    if (does === 'at' && !near) aim = angle;
  }
  function drag(e: PointerEvent) {
    if (e.pointerId !== grab?.id || !mine) return;
    const { x, y } = point(e);
    grab.moved ||= Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > 6;
    if (grab.does === 'carry') return move(x, y);
    // too near to the cue ball there is no direction
    if (Math.hypot(x - cue[0], y - cue[1]) < 2 * R) return;
    const angle = Math.atan2(y - cue[1], x - cue[0]);
    if (grab.does === 'at') aim = angle;
    else if (grab.moved)
      aim += 0.4 * Math.atan2(Math.sin(angle - grab.angle), Math.cos(angle - grab.angle));
    grab.angle = angle;
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== grab?.id) return;
    // a tap points the cue there
    if (mine && e.type === 'pointerup' && grab.does === 'turn' && !grab.moved) aim = grab.angle;
    grab = undefined;
  }
  function wheel(e: WheelEvent) {
    if (!mine || e.ctrlKey) return;
    e.preventDefault();
    aim += Math.sign(e.deltaY) * 0.1 * DEGREE;
  }

  const TURNS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
  const POWERS: Record<string, number> = { ArrowUp: 5, ArrowDown: -5 };
  const MOVES: Record<string, [number, number]> = {
    KeyW: [0, -1],
    KeyA: [-1, 0],
    KeyS: [0, 1],
    KeyD: [1, 0],
  };

  function key(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.key !== 'Escape' && (e.target as Element).matches('input'))
    )
      return;
    if (e.key === 'Escape' && game && !over) {
      e.preventDefault();
      if (!e.repeat) setMenu(!menu);
      return;
    }
    // on a button these keys press that button
    const enter = e.target === root && (e.code === 'Space' || e.code === 'Enter');
    const go = MOVES[e.code];
    if (menu || over || !game) {
      if (!enter || e.repeat) return;
      if (game && !over) setMenu(false);
      else start();
    } else if (!mine) {
      if (!enter && !(e.key in TURNS) && !(e.key in POWERS)) return;
    } else if (e.key in TURNS) aim += TURNS[e.key] * (e.shiftKey ? 0.05 : 1) * DEGREE;
    else if (e.key in POWERS) power = Math.min(100, Math.max(5, power + POWERS[e.key]));
    else if (go && seen.hand) {
      const by = e.shiftKey ? 2 : 20;
      // up is up on the screen, also when the table stands upright
      const [x, y] = tall ? [go[1], -go[0]] : go;
      move(cue[0] + x * by, cue[1] + y * by);
    } else if (enter) {
      if (!e.repeat) mineNow();
    } else return;
    e.preventDefault();
  }
</script>

{#snippet player(who: Who)}
  {const group = $derived(groupOf(seen, who))}
  {const those = $derived(
    seen.balls.flatMap((b, n) => (b && n && n !== 8 && kind(n) === group ? [n] : [])),
  )}
  {const turn = $derived(!over && seen.turn === who)}
  <section
    class={['player', { turn }]}
    aria-label="{nameOf(who, friend)}{turn ? ', playing' : ''}: {left(group, those.length)}"
  >
    <b><i aria-hidden="true">{turn ? '▸' : ''}</i>{nameOf(who, friend)}</b>
    <span aria-hidden="true">
      {#if group}
        {#each those.length ? those : [8] as n (n)}<svg viewBox="{-R} {-R} {2 * R} {2 * R}"
            ><Ball {n} plain={n !== 8} /></svg
          >{/each}
      {:else}
        <small>No group yet</small>
      {/if}
    </span>
  </section>
{/snippet}

{#snippet options()}
  <fieldset class="choice">
    <legend>Play against</legend>
    {#each RIVALS as option (option)}
      <label class={{ chosen: rival === option }}>
        <input type="radio" name="pool-rival" value={option} bind:group={rival} onchange={keep} />
        {RIVAL_NAMES[option]}
      </label>
    {/each}
  </fieldset>
  <label class="check"
    ><input type="checkbox" bind:checked={call} onchange={keep} /> Call the pocket for the 8</label
  >
{/snippet}

{#snippet help()}
  <details>
    <summary>How to play</summary>
    <p>
      The first shot is called the break. One of you plays the solids (1 to 7), the other the stripes
      (9 to 15): the first ball that is potted (sent into a pocket) after the break decides it. Hit a
      ball of your own first. Whoever pots one of their own goes on. When all of yours are down, pot
      the 8 to win. If it goes down earlier or with a foul, you lose. At the break it just comes back.
    </p>
    <p>
      It is a foul when the white cue ball goes down, or when it hits nothing or a wrong ball first. It
      is also one when no ball reaches a cushion (the edge of the table) or a pocket after the hit. The
      other one may put the cue ball anywhere then.
    </p>
    <p>
      The round button with the red dot is for spin: it shows where the cue hits the ball. Low brings
      the cue ball back after a hit, high sends it after the other one, left and right change its way
      off a cushion.
    </p>
    <p>
      <b>Mouse:</b> click or drag to aim, the wheel aims finely. <b>Touch:</b> tap to aim, drag to turn
      the cue. Drag the cue ball when it has a dashed ring.
    </p>
    <p>
      <b>Keys:</b> Left and Right aim, with Shift finely. Up and Down set the power. Space or Enter shoots.
      W, A, S and D move the cue ball when you may. Escape opens the menu and stops the balls until you go
      on.
    </p>
  </details>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="pool"
  role="application"
  aria-label="8-ball pool. Left and Right aim, Up and Down set the power, Space shoots."
  data-keys
  tabindex="0"
  bind:this={root}
  onkeydown={key}
>
  <header>
    {@render player(0)}
    {@render player(1)}
    <button
      type="button"
      class="g-btn icon"
      aria-label="Menu"
      title="Menu"
      disabled={menu || over}
      onclick={() => setMenu(true)}><Menu size={18} aria-hidden="true" /></button
    >
  </header>

  <p class="said" role="status">
    {phase === 'think' && !menu ? `${said} The bot is thinking…` : said}
  </p>
  <!-- only what changed is read out -->
  <p class="sr-only" role="status" aria-atomic="false">
    {#if mine && guide}
      <span>{pointing(guide.ball, guide.into, tall)}</span>
      <span>Power {power}%.</span>
    {/if}
  </p>

  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div
    class={['area', { mine }]}
    bind:this={area}
    onpointerdown={down}
    onpointermove={drag}
    onpointerup={up}
    onpointercancel={up}
    onclick={() => root.focus({ preventScroll: true })}
    onwheel={wheel}
  >
    <Table
      bind:plane
      {balls}
      {tall}
      {guide}
      legal={mine && seen.group ? legal : []}
      hand={mine && seen.hand}
      line={seen.stage === 'break'}
      cue={game && !over && phase !== 'think'
        ? {
            x: cue[0],
            y: cue[1],
            angle: aim / DEGREE,
            back: phase === 'roll' ? 0 : power * 1.6,
            does: phase === 'roll' ? 'hit' : phase === 'show' ? 'turn' : 'aim',
          }
        : undefined}
      pockets={calling && !over
        ? { called, call: mine ? (pocket) => (called = pocket) : undefined }
        : undefined}
    />
  </div>

  <div class="controls">
    <Spin bind:side bind:top disabled={!mine} />
    <button
      type="button"
      class="g-btn icon"
      aria-label="Turn the cue a little to the left"
      title="Aim a little to the left"
      disabled={!mine}
      onclick={() => (aim -= 0.1 * DEGREE)}
    >
      <ChevronLeft size={18} aria-hidden="true" />
    </button>
    <button
      type="button"
      class="g-btn icon"
      aria-label="Turn the cue a little to the right"
      title="Aim a little to the right"
      disabled={!mine}
      onclick={() => (aim += 0.1 * DEGREE)}
    >
      <ChevronRight size={18} aria-hidden="true" />
    </button>
    <label class="power">
      <span>Power <b class="tnum">{power}%</b></span>
      <input type="range" min="5" max="100" bind:value={power} disabled={!mine} />
    </label>
    <button
      type="button"
      class="btn-primary"
      disabled={!mine || (calling && called < 0)}
      onclick={mineNow}
    >
      {mine && calling && called < 0 ? 'Choose a pocket' : 'Shoot'}
    </button>
  </div>

  {#if menu || over || !game}
    <div class={['g-veil', { after: over }]}>
      {#if game && !over}
        <section class="g-card" aria-label="Menu">
          <h2>8-ball pool</h2>
          <button type="button" class="btn-primary" onclick={() => setMenu(false)}>Go on</button>
          <button type="button" class="g-btn" onclick={giveUp}>End this game</button>
          {#if !friend && game.frame.stage === 'play'}<p>Ending it counts as a loss.</p>{/if}
          {@render help()}
        </section>
      {:else}
        <form class="g-card" onsubmit={(e) => (e.preventDefault(), start())}>
          <h2>
            {over
              ? `${nameOf(game!.frame.winner!, friend)} ${game!.frame.winner || friend ? 'wins' : 'win'}`
              : '8-ball pool'}
          </h2>
          {#if over}<p>{said}</p>{/if}
          {@render options()}
          <button class="btn-primary">{over ? 'Play again' : 'Play'}</button>
          {#if rival !== 'friend'}<p>
              Wins in a row: {row[rival]}. Best: {api.best(rival) ?? 0}.
            </p>{/if}
          {@render help()}
        </form>
      {/if}
    </div>
  {/if}
</div>

<style>
  .pool {
    position: relative;
    display: grid;
    grid-template: auto auto minmax(0, 1fr) auto / minmax(0, 1fr);
    gap: 6px;
    width: 100%;
    height: 100%;
    padding: 8px;
    overflow: hidden;
    outline: none;
  }

  header {
    display: flex;
    gap: 6px;
  }
  .player {
    flex: 1;
    min-width: 0;
    padding: 2px 7px 4px;
    background: var(--g-panel);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-size: var(--fs-label);
    line-height: 18px;
  }
  .player.turn {
    border-color: var(--g-accent);
    background: var(--accent-soft);
  }
  .player b {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .player i {
    margin-right: 4px;
    color: var(--g-accent);
    font-style: normal;
  }
  .player i:empty {
    display: none;
  }
  .player span {
    display: flex;
    gap: 1px;
    height: 16px;
  }
  .player svg {
    flex: 0 1 16px;
    min-width: 0;
  }
  .player small {
    color: var(--g-muted);
    font-size: inherit;
  }
  .icon {
    flex: none;
    width: 40px;
    padding: 0;
  }

  .said {
    min-height: 36px;
    margin: 0;
    font-size: 13px;
    line-height: 18px;
  }

  .area {
    min-width: 0;
    min-height: 0;
    touch-action: none;
  }
  .area.mine {
    cursor: crosshair;
  }
  .pool:focus-visible .area {
    outline: 2px solid var(--g-accent);
    outline-offset: 1px;
    border-radius: var(--radius);
  }

  .controls {
    display: grid;
    grid-template: auto auto / 44px 40px 40px minmax(0, 1fr);
    gap: 4px 6px;
    align-items: center;
  }
  .controls .g-btn {
    height: 44px;
  }
  .controls .btn-primary {
    grid-column: 4;
    grid-row: 1;
    padding: 0 8px;
    white-space: nowrap;
  }
  .power {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 26px;
    font-size: var(--fs-label);
    font-weight: 600;
  }
  .power span {
    width: 80px;
  }
  .power input {
    flex: 1;
    min-width: 0;
    height: 26px;
    margin: 0;
  }

  @container game (min-width: 560px) {
    .controls {
      grid-template: auto / 44px 40px 40px minmax(0, 1fr) 160px;
    }
    .controls .btn-primary {
      grid-column: 5;
    }
    .power {
      grid-column: 4;
      height: 44px;
      padding: 0 8px;
    }
    .said {
      min-height: 20px;
      font-size: var(--fs-ui);
      line-height: 20px;
    }
  }
  /* a phone lying down: everything else beside the table */
  @container game (max-height: 479px) and (min-width: 560px) {
    .pool {
      grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr) 190px;
    }
    .area {
      grid-area: 1 / 1 / -1 / 2;
    }
    header {
      flex-wrap: wrap;
    }
    .player {
      flex-basis: 100%;
    }
    header .icon {
      flex: 1;
    }
    .said {
      font-size: 13px;
      line-height: 18px;
      overflow: auto;
    }
    .controls {
      grid-template: auto auto auto / 44px 1fr 1fr;
    }
    .controls .icon {
      width: 100%;
    }
    .controls .power,
    .controls .btn-primary {
      grid-column: 1 / -1;
      grid-row: auto;
    }
  }
  /* and a small one: the least height the page gives a game there is 280px */
  @container game (max-height: 339px) and (min-width: 560px) {
    .player {
      flex-basis: 0;
      padding-inline: 5px;
    }
    header .icon {
      flex-basis: 100%;
      height: 36px;
    }
    .controls .power {
      height: 26px;
      padding: 0;
    }
  }

  .g-card {
    max-height: 100%;
    overflow: auto;
  }
  .choice {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .choice legend {
    margin-bottom: 4px;
    padding: 0;
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .choice label {
    display: grid;
    place-items: center;
    min-height: 36px;
    background: var(--g-raised);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    cursor: pointer;
  }
  .choice label:hover {
    border-color: var(--g-muted);
  }
  .choice .chosen {
    background: var(--accent-soft);
    border-color: var(--g-accent);
    font-weight: 700;
  }
  .choice label:has(input:focus-visible) {
    outline: 2px solid var(--g-accent);
    outline-offset: 2px;
  }
  .choice input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    font-size: var(--fs-ui);
  }
  details {
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  summary {
    color: var(--g-accent);
    cursor: pointer;
  }
  details p {
    margin: 6px 0 0;
  }
</style>
