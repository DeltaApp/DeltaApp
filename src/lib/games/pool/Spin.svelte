<script lang="ts">
  let {
    side = $bindable(),
    top = $bindable(),
    disabled,
  }: { side: number; top: number; disabled: boolean } = $props();

  function set(x: number, y: number) {
    // no further out than the edge of the ball
    const d = Math.max(1, Math.hypot(x, y));
    side = Math.round((x / d) * 20) / 20;
    top = Math.round((y / d) * 20) / 20;
  }
  function drag(e: PointerEvent & { currentTarget: HTMLElement }) {
    const r = e.currentTarget.getBoundingClientRect();
    set(
      (e.clientX - r.left - r.width / 2) / (r.width * 0.36),
      (r.top + r.height / 2 - e.clientY) / (r.height * 0.36),
    );
  }
  const STEPS: Record<string, [number, number]> = {
    ArrowLeft: [-0.1, 0],
    ArrowRight: [0.1, 0],
    ArrowUp: [0, 0.1],
    ArrowDown: [0, -0.1],
  };
  function key(e: KeyboardEvent) {
    const by = STEPS[e.key];
    if (!by || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    set(side + by[0], top + by[1]);
  }
  const percent = (value: number) => `${Math.round(Math.abs(value) * 100)}%`;
  const said = $derived(
    [
      top && `${top > 0 ? 'high' : 'low'} ${percent(top)}`,
      side && `${side > 0 ? 'right' : 'left'} ${percent(side)}`,
    ]
      .filter(Boolean)
      .join(', ') || 'middle',
  );
</script>

<button
  type="button"
  class="g-btn"
  aria-label="Where the cue hits the ball: {said}. Arrow keys move it, Enter puts it back in the middle."
  title="Spin: {said}"
  {disabled}
  onkeydown={key}
  onpointerdown={(e) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag(e);
  }}
  onpointermove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && drag(e)}
  ondblclick={() => set(0, 0)}
  onclick={(e) => !e.detail && set(0, 0)}
>
  <svg viewBox="-50 -50 100 100" aria-hidden="true">
    <circle r="46" fill="#e9e6dc" />
    <path d="M-46 0H46M0 -46V46" stroke="#12141b" stroke-width="2" opacity="0.25" />
    <circle cx={side * 34} cy={-top * 34} r="10" fill="#b23f48" stroke="#12141b" stroke-width="3" />
  </svg>
</button>

<style>
  button {
    width: 44px;
    height: 44px;
    padding: 2px;
    touch-action: none;
  }
  svg {
    width: 100%;
    height: 100%;
  }
</style>
