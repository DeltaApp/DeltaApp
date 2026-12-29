<script lang="ts">
  import { onMount } from 'svelte';
  import Sheet from './Sheet.svelte';
  import { LETTERS } from './words';
  import {
    AREAS,
    completion,
    FINDS,
    indexOf,
    roomAt,
    roomById,
    ROOMS,
    T,
    type Progress,
    type Room,
  } from './world';

  interface Props {
    progress: Progress;
    /** where Glim is: x and y in tiles of that room */
    here?: { room: string; x: number; y: number };
    onclose: () => void;
  }
  let { progress, here, onclose }: Props = $props();

  /** An opening in the border of a room: `x` and `y` in tiles of the world, `n` tiles long. */
  interface Way {
    to: Room;
    side: 'left' | 'right' | 'up' | 'down';
    x: number;
    y: number;
    n: number;
  }

  const seen = $derived(new Set([...progress.rooms, ...(here ? [here.room] : [])]));
  const rooms = $derived(ROOMS.filter((r) => seen.has(r.id)));

  /** Tiles one can get through: no ground, and no gate, net or cracked wall that is still there. */
  function passable(room: Room, x: number, y: number) {
    const i = indexOf(room, x, y);
    const tile = room.tiles[i];
    return (
      tile !== T.SOLID &&
      (tile < T.CRACK ||
        room.barriers.some((b) => b.tiles.includes(i) && progress.opened.includes(b.id)))
    );
  }

  function waysOf(room: Room): Way[] {
    const ways: Way[] = [];
    const look = (side: Way['side'], tx: number, ty: number, dx: number, dy: number) => {
      const [x, y] = [room.x + tx, room.y + ty];
      const to = roomAt(x + dx, y + dy);
      if (!to || !passable(room, tx, ty) || !passable(to, x + dx - to.x, y + dy - to.y)) return;
      const last = ways.at(-1);
      if (
        last?.side === side &&
        last.to === to &&
        (dx ? last.y + last.n === y : last.x + last.n === x)
      )
        last.n++;
      else ways.push({ to, side, x, y, n: 1 });
    };
    for (let ty = 0; ty < room.h; ty++) look('left', 0, ty, -1, 0);
    for (let ty = 0; ty < room.h; ty++) look('right', room.w - 1, ty, 1, 0);
    for (let tx = 0; tx < room.w; tx++) look('up', tx, 0, 0, -1);
    for (let tx = 0; tx < room.w; tx++) look('down', tx, room.h - 1, 0, 1);
    return ways;
  }

  const MARGIN = 8;
  const left = $derived(Math.min(...rooms.map((r) => r.x)) - MARGIN);
  const top = $derived(Math.min(...rooms.map((r) => r.y)) - MARGIN);
  const width = $derived(Math.max(...rooms.map((r) => r.x + r.w)) + MARGIN - left);
  const height = $derived(Math.max(...rooms.map((r) => r.y + r.h)) + MARGIN - top);
  const place = (x: number, y: number, w?: number, h?: number) =>
    `left: calc(${x - left} * var(--t)); top: calc(${y - top} * var(--t));` +
    (w && h ? `width: calc(${w} * var(--t)); height: calc(${h} * var(--t))` : '');

  const areas = $derived(
    AREAS.map((name, area) => {
      const inside = (id: string) => roomById(id.split('/')[0]).area === area;
      const count = (all: string[], got: string[]) =>
        `${got.filter(inside).length} of ${all.filter(inside).length}`;
      return {
        name,
        seen: rooms.some((r) => r.area === area),
        floats: count(FINDS.float, progress.floats),
        letters: count(FINDS.letter, progress.letters),
        flasks: count(FINDS.flask, progress.flasks),
      };
    }),
  );
  const letters = $derived(Object.entries(LETTERS).filter(([id]) => progress.letters.includes(id)));

  let view: HTMLElement;
  let dot = $state<HTMLElement>();
  onMount(() => dot?.scrollIntoView({ block: 'center', inline: 'center' }));

  const STEPS: Record<string, [number, number]> = {
    ArrowLeft: [-60, 0],
    ArrowRight: [60, 0],
    ArrowUp: [0, -60],
    ArrowDown: [0, 60],
  };
  /** Moves the chart. At its edge the key goes on to the next control. */
  function onkeydown(e: KeyboardEvent) {
    const step = STEPS[e.key];
    if (!step) return;
    const [x, y] = [view.scrollLeft, view.scrollTop];
    view.scrollBy(...step);
    if (view.scrollLeft === x && view.scrollTop === y) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function describe(room: Room) {
    const ways = waysOf(room);
    const known = [...new Set(ways.filter((w) => seen.has(w.to.id)).map((w) => w.to.name))];
    const open = ways.filter((w) => !seen.has(w.to.id)).map((w) => w.side);
    return [
      `${room.name}, ${AREAS[room.area]}.`,
      here?.room === room.id && 'You are here.',
      progress.mooring === room.id
        ? 'Your light rests here.'
        : FINDS.mooring.includes(room.id) && 'It has a mooring.',
      known.length && `It leads to ${known.join(', ')}.`,
      open.length && `Not seen yet: the way ${open.join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' ');
  }
</script>

<Sheet title="Chart" {onclose} wide>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={view}
    class="view"
    role="region"
    aria-label="Chart, the arrow keys move it"
    tabindex="0"
    data-first
    {onkeydown}
  >
    <div
      class="paper"
      aria-hidden="true"
      style="width: calc({width} * var(--t)); height: calc({height} * var(--t))"
    >
      {#each rooms as room (room.id)}
        <div class="room area{room.area}" style={place(room.x, room.y, room.w, room.h)}></div>
      {/each}
      {#each rooms as room (room.id)}
        {#each waysOf(room) as way (way.side + way.x + ',' + way.y)}
          <div
            class={['way', way.side, { unknown: !seen.has(way.to.id) }]}
            style="{place(way.x, way.y)}--n: {way.n}"
          ></div>
        {/each}
        {#each room.things.filter((t) => t.kind === 'mooring') as thing (thing.id)}
          <div
            class={['mooring', { lit: progress.mooring === room.id }]}
            style={place(room.x + thing.x + 0.5, room.y + thing.y + 0.5)}
          ></div>
        {/each}
      {/each}
      {#if here}
        <div
          bind:this={dot}
          class="glim"
          style={place(roomById(here.room).x + here.x, roomById(here.room).y + here.y)}
        ></div>
      {/if}
    </div>
    <ul class="sr-only">
      {#each rooms as room (room.id)}<li>{describe(room)}</li>{/each}
    </ul>
  </div>
  <p class="tnum">
    {completion(progress)} % found{here ? `. You are in ${roomById(here.room).name}.` : ''}
  </p>
  <p aria-hidden="true">
    The round dot is you, squares are moorings. A bright bar at the edge of a room is a way you have
    not taken yet.
  </p>
  <table>
    <thead
      ><tr
        ><th scope="col">Area</th><th scope="col">Floats</th><th scope="col">Letters</th><th
          scope="col">Flasks</th
        ></tr
      ></thead
    >
    <tbody>
      {#each areas as area (area.name)}
        {#if area.seen}
          <tr
            ><th scope="row">{area.name}</th><td>{area.floats}</td><td>{area.letters}</td><td
              >{area.flasks}</td
            ></tr
          >
        {/if}
      {/each}
    </tbody>
  </table>
  {#if letters.length}
    <h3>Letters</h3>
    <ul class="letters">
      {#each letters as [id, text] (id)}
        <li>
          <p>{text}</p>
          <small>{roomById(id.split('/')[0]).name}</small>
        </li>
      {/each}
    </ul>
  {/if}
</Sheet>

<style>
  .view {
    --t: 2px;
    max-height: min(56cqh, 420px);
    flex: none;
    overflow: auto;
    background: #18202e;
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  .paper {
    position: relative;
    margin: auto;
  }
  .paper > div {
    position: absolute;
  }
  .room {
    background: #0b0f17;
    border: 1px solid #52657a;
    border-radius: 3px;
  }
  .way {
    background: #0b0f17;
  }
  .way.left,
  .way.right {
    width: calc(1 * var(--t));
    height: calc(var(--n) * var(--t));
  }
  .way.up,
  .way.down {
    width: calc(var(--n) * var(--t));
    height: calc(1 * var(--t));
  }
  .way.unknown {
    background: var(--g-accent);
  }
  .mooring {
    width: 5px;
    height: 5px;
    margin: -2px;
    border: 1px solid #ec9034;
  }
  .mooring.lit {
    background: #ffca66;
  }
  .glim {
    width: 7px;
    height: 7px;
    margin: -3px;
    background: #fff5d2;
    border-radius: 50%;
    box-shadow: 0 0 0 3px rgb(255 202 102 / 0.4);
  }
  p,
  h3 {
    margin: 0;
    font-size: var(--fs-ui);
  }
  table {
    border-collapse: collapse;
    font-size: var(--fs-ui);
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 6px 8px 6px 0;
    border-bottom: 1px solid var(--g-line);
    text-align: left;
    font-weight: 400;
  }
  .letters {
    display: grid;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  small {
    color: var(--g-muted);
    font-size: var(--fs-label);
  }
  @container game (min-width: 700px) {
    .view {
      --t: 3px;
    }
  }
</style>
