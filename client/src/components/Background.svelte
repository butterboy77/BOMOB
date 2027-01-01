<script lang="ts">
  /**
   * Decorative "audio flare": soft colour glows, two slow flowing waves and a low
   * spectrum analyser along the bottom. It lives behind everything at low opacity,
   * and only dances while the selected room is playing.
   */
  let { playing = false }: { playing?: boolean } = $props();

  const BARS = 48;
  // Deterministic pseudo-random so the layout is stable between renders.
  const bars = Array.from({ length: BARS }, (_, i) => {
    const r = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const rnd = Math.abs(r);
    return {
      hue: i / (BARS - 1),
      rest: 0.08 + rnd * 0.1,
      peak: 0.35 + Math.abs(Math.sin(i * 0.45)) * 0.55 + rnd * 0.1,
      dur: 0.7 + rnd * 0.9,
      delay: -rnd * 2,
    };
  });

  function wave(amp: number, len: number, phase: number): string {
    // A 2-screen-wide sine path so it can scroll seamlessly.
    let d = `M 0 ${50 + Math.sin(phase) * amp}`;
    for (let x = 0; x <= 2400; x += 20) d += ` L ${x} ${(50 + Math.sin((x / len) * Math.PI * 2 + phase) * amp).toFixed(1)}`;
    return d;
  }
</script>

<div class="bg" class:playing aria-hidden="true">
  <div class="glow g1"></div>
  <div class="glow g2"></div>
  <div class="glow g3"></div>

  <svg class="waves" viewBox="0 0 1200 100" preserveAspectRatio="none">
    <defs>
      <linearGradient id="wg1" x1="0" x2="1">
        <stop offset="0" stop-color="var(--spec-1)" />
        <stop offset="0.35" stop-color="var(--spec-2)" />
        <stop offset="0.7" stop-color="var(--spec-5)" />
        <stop offset="1" stop-color="var(--spec-6)" />
      </linearGradient>
      <linearGradient id="wg2" x1="0" x2="1">
        <stop offset="0" stop-color="var(--spec-4)" />
        <stop offset="0.5" stop-color="var(--spec-6)" />
        <stop offset="1" stop-color="var(--spec-1)" />
      </linearGradient>
    </defs>
    <path class="w w1" d={wave(18, 600, 0)} stroke="url(#wg1)" />
    <path class="w w2" d={wave(12, 400, 1.2)} stroke="url(#wg2)" />
    <path class="w w3" d={wave(24, 1200, 2.4)} stroke="url(#wg1)" />
  </svg>

  <div class="spectrum">
    {#each bars as b}
      <span
        style:--h={b.hue}
        style:--rest={b.rest}
        style:--peak={b.peak}
        style:--dur="{b.dur}s"
        style:--delay="{b.delay}s"
      ></span>
    {/each}
  </div>
</div>

<style>
  .bg {
    position: fixed;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    overflow: hidden;
    background: radial-gradient(ellipse at 50% -10%, #15121c 0%, var(--bg) 60%);
  }

  .glow {
    position: absolute;
    border-radius: 50%;
    filter: blur(70px);
    opacity: 0.22;
    transition: opacity 1.2s ease;
  }
  .g1 {
    width: 60vmax;
    height: 60vmax;
    left: -25vmax;
    top: -28vmax;
    background: var(--spec-1);
    opacity: 0.13;
  }
  .g2 {
    width: 50vmax;
    height: 50vmax;
    right: -22vmax;
    top: 30vh;
    background: var(--spec-5);
    opacity: 0.1;
  }
  .g3 {
    width: 45vmax;
    height: 30vmax;
    left: 10vw;
    bottom: -20vmax;
    background: var(--spec-6);
    opacity: 0.12;
  }
  .playing .g1 {
    opacity: 0.18;
  }
  .playing .g3 {
    opacity: 0.17;
  }

  .waves {
    position: absolute;
    left: 0;
    width: 100%;
    top: 42%;
    height: 22vh;
    opacity: 0.16;
    overflow: visible;
  }
  .w {
    fill: none;
    stroke-width: 1.6;
    vector-effect: non-scaling-stroke;
    animation: drift 26s linear infinite;
  }
  .w2 {
    animation-duration: 18s;
    opacity: 0.8;
  }
  .w3 {
    animation-duration: 40s;
    opacity: 0.55;
  }
  @keyframes drift {
    to {
      transform: translateX(-1200px);
    }
  }

  .spectrum {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(var(--tabbar-h) + var(--safe-bottom));
    height: 90px;
    display: flex;
    align-items: flex-end;
    gap: 3px;
    padding: 0 6px;
    opacity: 0.2;
    -webkit-mask-image: linear-gradient(to top, #000 30%, transparent);
    mask-image: linear-gradient(to top, #000 30%, transparent);
  }
  .spectrum span {
    flex: 1;
    height: 100%;
    border-radius: 3px 3px 0 0;
    transform-origin: bottom;
    transform: scaleY(var(--rest));
    background: linear-gradient(
      to top,
      color-mix(in oklab, var(--spec-1) calc((1 - var(--h)) * 100%), var(--spec-5)),
      color-mix(in oklab, var(--spec-3) calc((1 - var(--h)) * 100%), var(--spec-6))
    );
    transition: transform 0.8s ease;
  }
  .playing .spectrum span {
    animation: eq var(--dur) ease-in-out var(--delay) infinite alternate;
  }
  @keyframes eq {
    0% {
      transform: scaleY(var(--rest));
    }
    45% {
      transform: scaleY(var(--peak));
    }
    70% {
      transform: scaleY(calc(var(--peak) * 0.55));
    }
    100% {
      transform: scaleY(calc(var(--peak) * 0.85));
    }
  }
</style>
