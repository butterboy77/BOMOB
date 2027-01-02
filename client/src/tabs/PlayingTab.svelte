<script lang="ts">
  import Art from '../components/Art.svelte';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { isPlaying, skip, sourceLabel, togglePlay } from '../lib/actions';
  import { fmtTime } from '../lib/format';
  import { app, attempt, clock, livePosition, selectedGroup, setQueuePane } from '../lib/store.svelte';
  import { pushBack } from '../lib/backstack.svelte';

  type Search = { query: string; filter: 'songs' | 'artists' | 'albums' };
  /** Jump to MUSIC with a search ready; the phone's Back button returns here. */
  function searchFor(s: Search) {
    panelOpen = false;
    app.musicSearch = s;
    app.tab = 'music';
    pushBack(() => (app.tab = 'playing'));
  }

  const g = $derived(selectedGroup());
  const t = $derived(g?.track ?? null);
  let panelOpen = $state(false);

  // Close the info panel when the track changes.
  let lastTitle = '';
  $effect(() => {
    const key = `${g?.id}|${t?.title}`;
    if (key !== lastTitle) {
      lastTitle = key;
      panelOpen = false;
    }
  });

  const live = $derived(g?.source === 'stream' || (g?.source === 'connect' && !g.duration));
  const showProgress = $derived(!!g && !!t && !!g.duration && !live && g.source !== 'tv' && g.source !== 'linein');

  // ---- seeking
  let bar = $state<HTMLDivElement>()!;
  let seeking = $state(false);
  let seekPos = $state(0);
  const pos = $derived(g ? (seeking ? seekPos : livePosition(g, clock.now)) : 0);
  const pct = $derived(g?.duration ? Math.min(100, (pos / g.duration) * 100) : 0);

  function posFromEvent(e: PointerEvent): number {
    const r = bar.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    return f * (g?.duration ?? 0);
  }
  function seekDown(e: PointerEvent) {
    if (!g?.canSeek) return;
    bar.setPointerCapture(e.pointerId);
    seeking = true;
    seekPos = posFromEvent(e);
  }
  function seekMove(e: PointerEvent) {
    if (seeking) seekPos = posFromEvent(e);
  }
  function seekUp() {
    if (!seeking || !g) return;
    const target = seekPos;
    const id = g.id;
    g.position = target;
    app.receivedAt = Date.now();
    seeking = false;
    void attempt(() => api.seek(id, target));
  }

  const details = $derived.by(() => {
    if (!t || !g) return [] as [string, string, Search?][];
    const radio = g.source === 'stream' || g.source === 'tv' || g.source === 'linein';
    const withArtist = (x: string) => (t.artist ? `${x} ${t.artist}` : x);
    const rows: [string, string | undefined, Search?][] = [
      ['Title', t.title, radio ? undefined : { query: withArtist(t.title), filter: 'songs' }],
      ['Artist', t.artist, t.artist ? { query: t.artist, filter: 'artists' } : undefined],
      ['Album', t.album, t.album ? { query: withArtist(t.album), filter: 'albums' } : undefined],
      [
        'Album artist',
        t.albumArtist && t.albumArtist !== t.artist ? t.albumArtist : undefined,
        t.albumArtist ? { query: t.albumArtist, filter: 'artists' } : undefined,
      ],
      ['Released', t.year],
      ['Genre', t.genre],
      ['Track', t.trackNumber ? String(t.trackNumber) : undefined],
      ['Length', g.duration ? fmtTime(g.duration) : undefined],
      ['Station', t.station],
      ['Source', t.service ?? (sourceLabel(g) || undefined)],
      ['Queue', g.source === 'queue' && g.queueLength ? `Track ${g.trackNumber} of ${g.queueLength}` : undefined],
    ];
    return rows.filter((r): r is [string, string, Search?] => !!r[1]);
  });
</script>

<div class="playing">
  {#if !g}
    <div class="empty">
      <Icon name="playing" size={40} stroke={1.5} />
      <h3>No room selected</h3>
      {#if app.wide}
        <p>Tap a room on the left.</p>
      {:else}
        <p>Choose a room on the ROOMS tab.</p>
        <button class="pill" onclick={() => (app.tab = 'rooms')}>Go to Rooms</button>
      {/if}
    </div>
  {:else}
    {#if t?.art}
      <div class="bd-clip"><div class="backdrop" style:background-image="url('{t.art}')"></div></div>
    {/if}

    <div class="stage" style:--reserve="{g.source === 'queue' ? 322 : 246}px">
      <div class="artwrap">
        <Art src={t?.art} size="100%" radius={16} icon={g.source === 'tv' ? 'tv' : g.source === 'stream' ? 'radio' : 'music'} />
        {#if live && t}<span class="live">● Live</span>{/if}
        {#if t && !panelOpen}
          <button class="info" aria-label="Track details" onclick={() => (panelOpen = true)}>i</button>
        {/if}

        <!-- slide-up details panel -->
        <div class="panel" class:open={panelOpen} aria-hidden={!panelOpen} inert={!panelOpen}>
          <button class="close-panel" onclick={() => (panelOpen = false)}>
            <Icon name="down" size={22} stroke={2.6} />
            <span>Close panel</span>
          </button>
          <dl>
            {#each details as [k, v, search] (k)}
              <div class="d">
                <dt>{k}</dt>
                <dd>
                  {#if search}
                    <button class="find" onclick={() => searchFor(search)} aria-label="Search for {v}">
                      <span>{v}</span><Icon name="search" size={14} stroke={2.4} />
                    </button>
                  {:else}
                    {v}
                  {/if}
                </dd>
              </div>
            {/each}
          </dl>
          {#if details.length <= 3}
            <p class="note">The music source didn't provide any more detail for this track.</p>
          {/if}
        </div>
      </div>

      <div class="meta">
        {#if t}
          <button class="title" onclick={() => (panelOpen = !panelOpen)} aria-expanded={panelOpen} aria-label="{t.title}. Show track details">
            <span class="tt clamp2">{t.title}</span>
          </button>
          <div class="artist ellipsis">
            {t.artist ?? t.station ?? ''}{#if t.album}<span class="album">{' · ' + t.album}</span>{/if}
          </div>
        {:else}
          <div class="tt idle">Nothing playing</div>
          <div class="artist">Pick something on the MUSIC tab</div>
        {/if}
      </div>

      {#if showProgress}
        <div class="progress">
          <div
            class="pbar"
            class:seekable={g.canSeek}
            bind:this={bar}
            role="slider"
            tabindex="0"
            aria-label="Track position"
            aria-valuemin={0}
            aria-valuemax={Math.round(g.duration)}
            aria-valuenow={Math.round(pos)}
            onpointerdown={seekDown}
            onpointermove={seekMove}
            onpointerup={seekUp}
            onpointercancel={() => (seeking = false)}
          >
            <div class="rail"><div class="fill" style:width="{pct}%"></div></div>
            <div class="knob" class:active={seeking} style:left="{pct}%"></div>
          </div>
          <div class="times">
            <span>{fmtTime(pos)}</span>
            <span>-{fmtTime(Math.max(0, g.duration - pos))}</span>
          </div>
        </div>
      {:else}
        <div class="progress-spacer"></div>
      {/if}

      <div class="controls">
        {#if app.wide && app.roomy}
          <!-- Tablet: show/hide the queue as a column beside PLAYING -->
          <button
            class="side"
            class:on={app.showQueuePane}
            aria-pressed={app.showQueuePane}
            aria-label={app.showQueuePane ? 'Hide queue' : 'Show queue'}
            onclick={() => setQueuePane(!app.showQueuePane)}
          >
            <Icon name="queue" size={24} />
          </button>
        {:else}
          <button class="side" aria-label="Open queue" onclick={() => (app.tab = 'queue')}>
            <Icon name="queue" size={24} />
          </button>
        {/if}
        <button class="skip" aria-label="Previous track" disabled={!g.canSkip} onclick={() => skip(g, 'previous')}>
          <Icon name="prev" size={34} />
        </button>
        <button
          class="main"
          aria-label={isPlaying(g) ? 'Pause' : 'Play'}
          disabled={!t || (!g.canPause && isPlaying(g))}
          onclick={() => togglePlay(g)}
        >
          <Icon name={isPlaying(g) ? 'pause' : 'play'} size={34} />
        </button>
        <button class="skip" aria-label="Next track" disabled={!g.canSkip} onclick={() => skip(g, 'next')}>
          <Icon name="next" size={34} />
        </button>
        <button class="side vol" aria-label="Volume" onclick={() => (app.volumeFor = g.id)}>
          <Icon name={g.muted ? 'mute' : 'volume'} size={24} />
          <span>{g.volume}</span>
        </button>
      </div>

      {#if g.source === 'queue'}
        <div class="upnext">
          {#if g.next}
            <Art src={g.next.art} size={44} radius={7} />
          {/if}
          <div class="nt">
            <div class="eyebrow">Up next</div>
            {#if g.next}
              <div class="ellipsis n1">{g.next.title}{#if g.next.artist}<span class="n2">{' · ' + g.next.artist}</span>{/if}</div>
            {:else}
              <div class="ellipsis n2">
                {g.shuffle ? 'Shuffle is on, so the next track is a surprise.' : g.repeat === 'one' ? 'Repeating this track.' : 'End of the queue.'}
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .playing {
    position: relative;
    height: 100%;
    padding: 12px 18px 16px;
    /* lets the artwork size itself from the available height (cqh units) */
    container-type: size;
  }
  .bd-clip {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .backdrop {
    position: absolute;
    inset: -40px;
    background-size: cover;
    background-position: center;
    filter: blur(50px) saturate(1.4);
    opacity: 0.32;
    transform: scale(1.1);
    pointer-events: none;
    -webkit-mask-image: linear-gradient(to bottom, #000 30%, transparent 85%);
    mask-image: linear-gradient(to bottom, #000 30%, transparent 85%);
  }
  .stage {
    position: relative;
    max-width: 520px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }
  .artwrap {
    position: relative;
    /* Fallback, then: whatever height is left after the text, progress, controls and up-next. */
    width: min(100%, 34dvh);
    width: min(100%, max(150px, calc(100cqh - var(--reserve))));
    aspect-ratio: 1;
    margin: 0 auto;
    border-radius: 16px;
    overflow: hidden;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(255, 255, 255, 0.08);
  }
  .live {
    position: absolute;
    top: 10px;
    left: 10px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--accent);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .panel {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 78%;
    overflow: auto;
    padding: 0 16px 14px;
    background: rgba(8, 8, 12, 0.86);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border-top: 1px solid var(--border-strong);
    border-radius: 16px 16px 0 0;
    transform: translateY(101%);
    transition: transform 0.32s cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  .panel.open {
    transform: translateY(0);
  }
  .close-panel {
    position: sticky;
    top: 0;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 48px;
    margin-bottom: 4px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    background: rgba(8, 8, 12, 0.92);
    border-bottom: 1px solid var(--border);
  }
  .close-panel :global(svg) {
    color: var(--accent);
  }
  dl {
    margin: 0;
    display: grid;
  }
  .d {
    display: flex;
    justify-content: space-between;
    gap: 14px;
    padding: 8px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  }
  dt {
    color: var(--text-faint);
    font-size: 13px;
    font-weight: 600;
    flex: none;
  }
  dd {
    margin: 0;
    flex: 1;
    min-width: 0;
    text-align: right;
    font-size: 14px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .find {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    max-width: 100%;
    gap: 6px;
    text-align: right;
    overflow-wrap: anywhere;
    font-size: 14px;
    font-weight: 600;
    color: #fff;
    text-decoration: underline;
    text-decoration-color: rgba(255, 45, 85, 0.7);
    text-underline-offset: 3px;
    padding: 2px 0;
  }
  .find span {
    min-width: 0;
  }
  .find :global(svg) {
    flex: none;
    color: var(--accent);
  }
  .note {
    font-size: 12px;
    color: var(--text-faint);
    margin: 10px 0 0;
  }

  .info {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border: 1.5px solid rgba(255, 255, 255, 0.7);
    font-family: Georgia, 'Times New Roman', serif;
    font-style: italic;
    font-weight: 700;
    font-size: 21px;
    line-height: 1;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
  }
  .info:active {
    background: var(--accent);
    border-color: var(--accent);
  }
  .meta {
    margin-top: 14px;
    text-align: center;
  }
  .title {
    display: block;
    width: 100%;
    text-align: center;
  }
  .tt {
    color: #fff;
    font-size: 25px;
    font-weight: 800;
    line-height: 1.15;
    letter-spacing: -0.01em;
  }
  .tt.idle {
    color: var(--text-dim);
  }
  .artist {
    margin-top: 6px;
    font-size: 17px;
    color: var(--text-dim);
    font-weight: 550;
  }
  .album {
    color: var(--text-faint);
  }

  .progress {
    margin-top: 10px;
  }
  .progress-spacer {
    height: 10px;
  }
  .pbar {
    position: relative;
    height: 30px;
    touch-action: none;
  }
  .pbar.seekable {
    cursor: pointer;
  }
  .rail {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: 6px;
    margin-top: -3px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.16);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: linear-gradient(90deg, var(--spec-5), var(--spec-6) 50%, var(--accent));
  }
  .knob {
    position: absolute;
    top: 50%;
    width: 16px;
    height: 16px;
    margin: -8px 0 0 -8px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 10px rgba(255, 45, 85, 0.6);
    transition: transform 0.12s;
  }
  .knob.active {
    transform: scale(1.35);
  }
  .times {
    display: flex;
    justify-content: space-between;
    font-size: 12.5px;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }

  .controls {
    margin-top: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .skip,
  .side,
  .main {
    display: grid;
    place-items: center;
    border-radius: 50%;
    transition: transform 0.08s, background 0.12s;
  }
  .skip {
    width: 64px;
    height: 64px;
  }
  .side {
    width: 54px;
    height: 54px;
    border: 1.5px solid var(--border);
    color: var(--text-dim);
  }
  .side.on {
    color: #fff;
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  /* Plenty of width (tablet landscape): artwork on the left, everything else beside it. */
  /* Side by side when wide, or when short and landscape-ish (smaller tablets held sideways). */
  @container ((min-width: 700px) and (orientation: landscape)) or ((min-width: 420px) and (max-height: 520px)) {
    .stage {
      max-width: 1100px;
      height: 100%;
      display: grid;
      grid-template-columns: auto minmax(300px, 1fr);
      column-gap: 40px;
      align-content: center;
      align-items: center;
    }
    .stage > :global(*) {
      grid-column: 2;
    }
    .artwrap {
      grid-column: 1;
      grid-row: 1 / span 6;
      width: min(calc(50cqw - 40px), calc(100cqh - 24px));
      margin: 0;
    }
    .meta {
      margin-top: 0;
      text-align: left;
    }
    .title {
      text-align: left;
    }
    .controls {
      margin-top: 16px;
    }
  }
  .side.vol {
    display: flex;
    flex-direction: column;
    gap: 0;
    font-size: 11px;
    font-weight: 800;
    color: var(--text);
    border-color: var(--border-strong);
    justify-content: center;
    align-items: center;
  }
  .main {
    width: 76px;
    height: 76px;
    background: #fff;
    color: #000;
    box-shadow: 0 0 0 6px rgba(255, 255, 255, 0.08), 0 10px 30px rgba(255, 45, 85, 0.25);
  }
  .skip:active:not(:disabled),
  .side:active,
  .main:active:not(:disabled) {
    transform: scale(0.92);
  }
  .skip:active:not(:disabled),
  .side:active {
    background: var(--surface-3);
  }

  .upnext {
    margin-top: 12px;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 64px;
    padding: 10px 12px;
    border-radius: var(--radius);
    background: rgba(18, 18, 24, 0.78);
    border: 1px solid var(--border);
  }
  .nt {
    min-width: 0;
    flex: 1;
  }
  .n1 {
    margin-top: 2px;
    font-weight: 650;
  }
  .n2 {
    font-size: 13.5px;
    font-weight: 400;
    color: var(--text-dim);
  }
  /* Tablets held upright: stacked like a phone, but allowed to grow to use the extra room. */
  @container (min-width: 600px) and (orientation: portrait) and (min-height: 820px) {
    .stage {
      max-width: min(720px, 100%);
    }
  }
  @container (min-width: 420px) and (max-width: 699.98px) and (max-height: 520px) {
    .stage {
      grid-template-columns: auto minmax(210px, 1fr);
      column-gap: 20px;
    }
    .artwrap {
      width: min(calc(42cqw - 20px), calc(100cqh - 24px));
    }
    .controls {
      margin-top: 8px;
    }
  }
</style>
