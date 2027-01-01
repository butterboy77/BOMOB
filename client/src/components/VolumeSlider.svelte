<script lang="ts">
  /**
   * Volume slider that never jumps:
   *  - the − / + caps step by VOLUME_STEP (hold to repeat),
   *  - tapping the track steps VOLUME_STEP towards the tap,
   *  - dragging (thumb or track) moves relative to where your finger started.
   */
  import Icon from './Icon.svelte';
  import { VOLUME_STEP } from '../lib/config';

  let {
    value,
    muted = false,
    label = 'Volume',
    onchange,
    oninteract,
  }: {
    value: number;
    muted?: boolean;
    label?: string;
    onchange: (v: number) => void;
    oninteract?: () => void;
  } = $props();

  let local = $state(0);
  let dragging = $state(false);
  let lastLocal = 0;
  let resync: ReturnType<typeof setTimeout> | undefined;

  // Follow the server value unless the user has just changed it (avoids jitter while dragging).
  $effect(() => {
    const v = value;
    if (!dragging && Date.now() - lastLocal > 1500) local = v;
  });

  // ---- throttled sending
  let pending: number | null = null;
  let lastSent = 0;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (pending == null) return;
    onchange(pending);
    pending = null;
    lastSent = Date.now();
  }
  function set(v: number) {
    const nv = Math.max(0, Math.min(100, Math.round(v)));
    oninteract?.();
    lastLocal = Date.now();
    clearTimeout(resync);
    resync = setTimeout(() => {
      if (!dragging) local = value;
    }, 1800);
    if (nv === local && pending == null) return;
    local = nv;
    pending = nv;
    clearTimeout(sendTimer);
    const wait = 160 - (Date.now() - lastSent);
    if (wait <= 0) flush();
    else sendTimer = setTimeout(flush, wait);
  }
  const step = (dir: 1 | -1) => set(local + dir * VOLUME_STEP);

  // ---- track gestures
  let track: HTMLDivElement;
  let startX = 0;
  let startVal = 0;
  let moved = false;

  function down(e: PointerEvent) {
    if (e.button > 0) return;
    track.setPointerCapture(e.pointerId);
    startX = e.clientX;
    startVal = local;
    moved = false;
    dragging = true;
    oninteract?.();
  }
  function move(e: PointerEvent) {
    if (!dragging) return;
    const dx = e.clientX - startX;
    if (!moved && Math.abs(dx) < 6) return;
    moved = true;
    const w = track.getBoundingClientRect().width || 1;
    set(startVal + (dx / w) * 100);
  }
  function up(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    if (!moved) {
      const r = track.getBoundingClientRect();
      const thumbX = r.left + (local / 100) * r.width;
      step(e.clientX >= thumbX ? 1 : -1);
    }
    flush();
  }

  // ---- hold-to-repeat on the caps
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  function holdStart(e: PointerEvent, dir: 1 | -1) {
    if (e.button > 0) return;
    step(dir);
    const repeat = () => {
      step(dir);
      holdTimer = setTimeout(repeat, 140);
    };
    holdTimer = setTimeout(repeat, 450);
  }
  function holdEnd() {
    clearTimeout(holdTimer);
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step(-1);
    else return;
    e.preventDefault();
  }
</script>

<div class="vs" class:muted>
  <button
    class="cap"
    aria-label="Volume down"
    onpointerdown={(e) => holdStart(e, -1)}
    onpointerup={holdEnd}
    onpointerleave={holdEnd}
    onpointercancel={holdEnd}
    onclick={(e) => e.detail === 0 && step(-1)}
  >
    <Icon name="minus" size={20} stroke={2.6} />
  </button>

  <div
    class="track"
    bind:this={track}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={local}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={() => (dragging = false)}
    onkeydown={key}
  >
    <div class="rail">
      <div class="fill" style:width="{local}%"></div>
    </div>
    <div class="thumb" class:active={dragging} style:left="{local}%"></div>
  </div>

  <button
    class="cap"
    aria-label="Volume up"
    onpointerdown={(e) => holdStart(e, 1)}
    onpointerup={holdEnd}
    onpointerleave={holdEnd}
    onpointercancel={holdEnd}
    onclick={(e) => e.detail === 0 && step(1)}
  >
    <Icon name="plus" size={20} stroke={2.6} />
  </button>

  <div class="num">{local}</div>
</div>

<style>
  .vs {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .cap {
    width: 44px;
    height: 44px;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    border: 1.5px solid var(--border-strong);
    background: var(--surface);
    transition: background 0.12s, transform 0.1s;
    touch-action: none;
  }
  .cap:active {
    background: var(--surface-3);
    transform: scale(0.92);
  }
  .track {
    position: relative;
    flex: 1;
    height: 44px;
    touch-action: none;
    cursor: pointer;
    margin: 0 8px;
  }
  .rail {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: 8px;
    margin-top: -4px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.16);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 4px;
    background: linear-gradient(90deg, var(--spec-5), var(--spec-6) 50%, var(--accent));
    transition: width 0.08s linear;
  }
  .thumb {
    position: absolute;
    top: 50%;
    width: 24px;
    height: 24px;
    margin: -12px 0 0 -12px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 0 4px rgba(255, 45, 85, 0.25), 0 2px 10px rgba(0, 0, 0, 0.5);
    transition: left 0.08s linear, transform 0.12s;
  }
  .thumb.active {
    transform: scale(1.18);
  }
  .num {
    width: 40px;
    text-align: right;
    font-size: 20px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .muted .fill {
    background: rgba(255, 255, 255, 0.35);
  }
  .muted .num {
    color: var(--text-faint);
    text-decoration: line-through;
  }
</style>
