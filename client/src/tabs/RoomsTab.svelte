<script lang="ts">
  import Art from '../components/Art.svelte';
  import Eq from '../components/Eq.svelte';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { isPlaying, skip, sourceLabel, togglePlay } from '../lib/actions';
  import { app, attempt, selectGroup } from '../lib/store.svelte';
  import { sortable } from '../lib/sortable';
  import type { GroupState } from '../lib/types';

  function reorder(from: number, to: number) {
    const list = [...app.groups];
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    app.groups = list;
    void attempt(() => api.order(list.map((g) => g.id)));
  }

  function openVolume(g: GroupState) {
    selectGroup(g.id);
    app.volumeFor = g.id;
  }
  function openLink(g: GroupState) {
    selectGroup(g.id);
    app.linkFor = g.id;
  }
  function detail(g: GroupState): string {
    if (!g.track) return 'Nothing playing';
    const src = sourceLabel(g);
    if (g.source === 'tv' || g.source === 'linein') return src;
    return g.track.artist ? `${g.track.title} — ${g.track.artist}` : g.track.title;
  }
</script>

<div class="rooms">
  {#if app.groups.length === 0}
    <div class="empty">
      <Icon name="rooms" size={40} stroke={1.5} />
      <h3>{app.connected ? 'Looking for your rooms…' : 'Bridge offline'}</h3>
      <p>{app.connected ? app.status : 'Check that the BOMOB container is running.'}</p>
    </div>
  {:else}
    <p class="tip">Tap a room to control it. Drag <Icon name="grip" size={14} /> to reorder.</p>
    <div class="list" use:sortable={{ handle: '.grip', onReorder: reorder }}>
      {#each app.groups as g (g.id)}
        {@const selected = g.id === app.selectedId}
        <div
          class="bar"
          class:selected
          data-sort-item
          role="button"
          tabindex="0"
          aria-pressed={selected}
          onclick={() => selectGroup(g.id)}
          onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), selectGroup(g.id))}
        >
          <div class="top">
            <button class="grip" aria-label="Drag to reorder {g.name}" onclick={(e) => e.stopPropagation()}>
              <Icon name="grip" size={20} />
            </button>
            <Art src={g.track?.art} size={58} radius={9} icon={g.source === 'tv' ? 'tv' : g.source === 'stream' ? 'radio' : 'music'} />
            <div class="info">
              <div class="name clamp2">
                {g.members.map((m) => m.name).join(' + ')}
              </div>
              <div class="track clamp2">{detail(g)}</div>
              <div class="state">
                {#if isPlaying(g)}<Eq size={11} /> Playing{:else if g.state === 'PAUSED'}Paused{:else if g.track}Stopped{:else}Idle{/if}
                {#if g.members.length > 1}<span class="badge">{g.members.length} rooms</span>{/if}
              </div>
            </div>
          </div>

          <div class="controls">
            <button class="ctl link" class:grouped={g.members.length > 1} aria-label="Group rooms with {g.name}" onclick={() => openLink(g)}>
              <Icon name="link" size={20} />
            </button>
            <button class="ctl vol" aria-label="Volume for {g.name}" onclick={() => openVolume(g)}>
              <Icon name={g.muted ? 'mute' : 'volume'} size={20} />
              <span class="vnum">{g.volume}</span>
              <span class="vbar"><span style:width="{g.volume}%"></span></span>
            </button>
            <div class="spacer"></div>
            <button class="ctl" aria-label="Previous track" disabled={!g.canSkip} onclick={() => (selectGroup(g.id), skip(g, 'previous'))}>
              <Icon name="prev" size={20} />
            </button>
            <button
              class="ctl play"
              aria-label={isPlaying(g) ? 'Pause' : 'Play'}
              disabled={!g.track || (!g.canPause && isPlaying(g))}
              onclick={() => (selectGroup(g.id), togglePlay(g))}
            >
              <Icon name={isPlaying(g) ? 'pause' : 'play'} size={22} />
            </button>
            <button class="ctl" aria-label="Next track" disabled={!g.canSkip} onclick={() => (selectGroup(g.id), skip(g, 'next'))}>
              <Icon name="next" size={20} />
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .rooms {
    padding: 12px 14px 28px;
    /* Room bars adapt to the space they get (phone screen or tablet side column). */
    container-type: inline-size;
  }
  .tip {
    margin: 2px 4px 12px;
    font-size: 12px;
    color: var(--text-faint);
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .bar {
    position: relative;
    padding: 10px 12px 10px 4px;
    border-radius: var(--radius);
    background: rgba(18, 18, 24, 0.82);
    border: 1.5px solid var(--border);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    cursor: pointer;
    transition: border-color 0.18s, box-shadow 0.18s, background 0.18s;
    outline: none;
  }
  .bar.selected {
    border: 2px solid var(--accent);
    background: linear-gradient(120deg, rgba(255, 45, 85, 0.13), rgba(18, 18, 24, 0.9) 55%);
    box-shadow: 0 0 0 4px rgba(255, 45, 85, 0.12), 0 8px 30px rgba(255, 45, 85, 0.2);
    padding: 9.5px 11.5px 9.5px 3.5px;
  }
  .bar:focus-visible {
    box-shadow: 0 0 0 3px var(--accent-glow);
  }
  .bar:global(.sort-dragging) {
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.7);
    border-color: var(--border-strong);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .grip {
    width: 34px;
    height: 58px;
    display: grid;
    place-items: center;
    color: var(--text-faint);
    touch-action: none;
    cursor: grab;
    flex: none;
  }
  .info {
    min-width: 0;
    flex: 1;
  }
  .name {
    font-size: 18px;
    font-weight: 750;
    letter-spacing: -0.005em;
  }
  .track {
    margin-top: 2px;
    font-size: 14.5px;
    color: var(--text-dim);
  }
  .state {
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .badge {
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    letter-spacing: 0.06em;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    padding-left: 8px;
  }
  .spacer {
    flex: 1;
  }
  .ctl {
    height: 44px;
    min-width: 44px;
    border-radius: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 1.5px solid var(--border);
    background: rgba(255, 255, 255, 0.03);
    transition: background 0.12s, transform 0.08s, border-color 0.12s;
  }
  .ctl:active:not(:disabled) {
    background: var(--surface-3);
    transform: scale(0.94);
  }
  .ctl.play {
    min-width: 52px;
    background: #fff;
    color: #000;
    border-color: #fff;
  }
  .ctl.link.grouped {
    color: var(--accent);
    border-color: rgba(255, 45, 85, 0.5);
  }
  .ctl.vol {
    padding: 0 10px;
    min-width: 92px;
    justify-content: flex-start;
  }
  .vnum {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    font-size: 15px;
    width: 24px;
    text-align: right;
  }
  .vbar {
    width: 26px;
    height: 4px;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.18);
    overflow: hidden;
  }
  .vbar span {
    display: block;
    height: 100%;
    background: linear-gradient(90deg, var(--spec-5), var(--accent));
  }
  @container (max-width: 360px) {
    .vbar {
      display: none;
    }
    .ctl.vol {
      min-width: 70px;
    }
    .controls {
      gap: 5px;
    }
  }
</style>
