<script lang="ts">
  import { tick, untrack } from 'svelte';
  import Art from '../components/Art.svelte';
  import Eq from '../components/Eq.svelte';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { isPlaying } from '../lib/actions';
  import { fmtDuration, fmtTime } from '../lib/format';
  import { sortable } from '../lib/sortable';
  import { app, attempt, patchGroup, selectedGroup } from '../lib/store.svelte';
  import type { QueueItem, Repeat } from '../lib/types';

  let { active }: { active: boolean } = $props();

  const g = $derived(selectedGroup());
  let items = $state<QueueItem[]>([]);
  let loadedFor = $state(''); // `${groupId}|${version}`
  let loading = $state(false);
  let error = $state('');
  let editing = $state(false);
  let confirmClear = $state(false);
  let root: HTMLDivElement;
  let lastGroup = '';

  async function fetchQueue(groupId: string, version: string, scrollToCurrent: boolean) {
    loading = true;
    try {
      const res = await api.queue(groupId);
      if (selectedGroup()?.id !== groupId) return;
      items = res.items;
      loadedFor = `${groupId}|${version}`;
      error = '';
      if (scrollToCurrent) {
        await tick();
        root?.querySelector('[data-current]')?.scrollIntoView({ block: 'center' });
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

  // (Re)load when shown, when the room changes, or when the queue changes anywhere.
  $effect(() => {
    if (!active || !g) return;
    const key = `${g.id}|${g.queueVersion}`;
    if (key === untrack(() => loadedFor)) return;
    const groupChanged = g.id !== lastGroup;
    lastGroup = g.id;
    if (groupChanged) {
      items = [];
      editing = false;
    }
    void fetchQueue(g.id, g.queueVersion, groupChanged);
  });

  const onQueue = $derived(g?.source === 'queue');
  const total = $derived(items.reduce((s, i) => s + (i.duration ?? 0), 0));

  function toggleShuffle() {
    if (!g) return;
    const shuffle = !g.shuffle;
    patchGroup(g.id, { shuffle });
    void attempt(() => api.playMode(g.id, { shuffle }));
  }
  function cycleRepeat() {
    if (!g) return;
    const order: Repeat[] = ['none', 'all', 'one'];
    const repeat = order[(order.indexOf(g.repeat) + 1) % order.length];
    patchGroup(g.id, { repeat });
    void attempt(() => api.playMode(g.id, { repeat }));
  }
  const repeatLabel = $derived(g?.repeat === 'all' ? 'Repeat all' : g?.repeat === 'one' ? 'Repeat one' : 'Repeat off');

  function playAt(item: QueueItem) {
    if (!g || editing) return;
    patchGroup(g.id, { trackNumber: item.position, state: 'PLAYING', source: 'queue' });
    void attempt(() => api.queuePlay(g.id, item.position));
  }

  function remove(item: QueueItem) {
    if (!g) return;
    items = items.filter((i) => i !== item).map((i, idx) => ({ ...i, position: idx + 1 }));
    void attempt(() => api.queueRemove(g.id, [item.position]));
  }

  function move(from: number, to: number) {
    if (!g) return;
    const list = [...items];
    const [m] = list.splice(from, 1);
    list.splice(to, 0, m);
    items = list.map((i, idx) => ({ ...i, position: idx + 1 }));
    void attempt(() => api.queueMove(g.id, from + 1, to + 1));
  }

  async function clearAll() {
    if (!g) return;
    if (!confirmClear) {
      confirmClear = true;
      setTimeout(() => (confirmClear = false), 3000);
      return;
    }
    confirmClear = false;
    items = [];
    await attempt(() => api.queueClear(g.id), 'Queue cleared');
  }
</script>

<div class="queue" bind:this={root}>
  {#if !g}
    <div class="empty">
      <Icon name="queue" size={40} stroke={1.5} />
      <h3>No room selected</h3>
      {#if app.wide}
        <p>Tap a room on the left to see its queue.</p>
      {:else}
        <p>Choose a room on the ROOMS tab to see its queue.</p>
        <button class="pill" onclick={() => (app.tab = 'rooms')}>Go to Rooms</button>
      {/if}
    </div>
  {:else}
    <div class="toolbar">
      <button class="pill mode" class:on={g.shuffle} aria-pressed={g.shuffle} onclick={toggleShuffle}>
        <Icon name="shuffle" size={20} stroke={2.2} />
        <span class="lab"><span class="k">Shuffle</span><span class="v">{g.shuffle ? 'On' : 'Off'}</span></span>
      </button>
      <button class="pill mode" class:on={g.repeat !== 'none'} onclick={cycleRepeat} aria-label="{repeatLabel}. Tap to change">
        <span class="rep">
          <Icon name="repeat" size={18} stroke={2.2} />
          {#if g.repeat === 'one'}<span class="one">1</span>{/if}
        </span>
        <span class="lab"><span class="k">Repeat</span><span class="v">{g.repeat === 'all' ? 'All' : g.repeat === 'one' ? 'One' : 'Off'}</span></span>
      </button>
      <button class="pill edit" class:editing onclick={() => (editing = !editing)} disabled={items.length === 0 && !editing}>
        <Icon name={editing ? 'check' : 'edit'} size={18} stroke={2.2} />
        <span>{editing ? 'Done' : 'Edit'}</span>
      </button>
    </div>

    {#if !onQueue && g.source !== 'none'}
      <p class="hint">
        {g.source === 'tv' ? 'TV audio is playing.' : g.source === 'linein' ? 'Line-In is playing.' : 'A radio station or stream is playing.'}
        Tap any track below to switch back to the queue.
      </p>
    {/if}

    {#if editing}
      <div class="editbar">
        <span>Drag <Icon name="grip" size={14} /> to move · tap <Icon name="trash" size={14} /> to remove</span>
        <button class="clearq" class:confirm={confirmClear} onclick={clearAll}>{confirmClear ? 'Tap again to clear' : 'Clear queue'}</button>
      </div>
    {/if}

    {#if items.length > 0}
      <div class="summary">{items.length} tracks{total ? ` · ${fmtDuration(total)}` : ''}</div>
    {/if}

    {#if error && items.length === 0}
      <div class="empty"><h3>Couldn't load the queue</h3><p>{error}</p></div>
    {:else if loading && items.length === 0}
      <div class="empty">Loading queue…</div>
    {:else if items.length === 0}
      <div class="empty">
        <h3>The queue is empty</h3>
        <p>Find something on the MUSIC tab and choose “Add to end of queue”.</p>
        <button class="pill" onclick={() => (app.tab = 'music')}>Browse music</button>
      </div>
    {:else}
      <div class="list" use:sortable={{ handle: '.grip', onReorder: move, enabled: editing }}>
        {#each items as item (item.position + ':' + item.title)}
          {@const current = onQueue && item.position === g.trackNumber}
          <div
            class="row"
            class:current
            class:editing
            data-sort-item
            data-current={current ? '' : undefined}
            role="button"
            tabindex="0"
            onclick={() => playAt(item)}
            onkeydown={(e) => e.key === 'Enter' && playAt(item)}
          >
            {#if editing}
              <button class="del" aria-label="Remove {item.title}" onclick={(e) => (e.stopPropagation(), remove(item))}>
                <Icon name="trash" size={20} />
              </button>
            {:else}
              <span class="pos">
                {#if current}<Eq active={isPlaying(g)} size={14} />{:else}{item.position}{/if}
              </span>
            {/if}
            <Art src={item.art} size={46} radius={7} />
            <div class="txt">
              <div class="t clamp2">{item.title}</div>
              <div class="s ellipsis">{[item.artist, item.album].filter(Boolean).join(' · ')}</div>
            </div>
            {#if editing}
              <button class="grip" aria-label="Drag to move {item.title}" onclick={(e) => e.stopPropagation()}>
                <Icon name="grip" size={22} />
              </button>
            {:else if item.duration}
              <span class="dur">{fmtTime(item.duration)}</span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .queue {
    padding: 0 14px 28px;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    gap: 8px;
    padding: 12px 0 12px;
    background: linear-gradient(to bottom, rgba(5, 5, 7, 0.97) 78%, transparent);
  }
  .mode,
  .edit {
    flex: 1;
    min-height: 54px;
    padding: 0 10px;
    font-size: 11.5px;
    letter-spacing: 0.08em;
  }
  .lab {
    display: grid;
    text-align: left;
    line-height: 1.15;
  }
  .k {
    font-size: 10.5px;
    font-weight: 700;
    opacity: 0.85;
  }
  .v {
    font-size: 15px;
    font-weight: 850;
    letter-spacing: 0.06em;
  }
  .edit.editing {
    background: #fff;
    color: #000;
    border-color: #fff;
  }
  .rep {
    position: relative;
    display: inline-grid;
  }
  .one {
    position: absolute;
    right: -6px;
    top: -6px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
    color: var(--accent);
    font-size: 10px;
    font-weight: 900;
    display: grid;
    place-items: center;
    letter-spacing: 0;
  }
  .hint {
    margin: 0 4px 10px;
    font-size: 13px;
    color: var(--text-dim);
  }
  .editbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 0 2px 10px;
    font-size: 12.5px;
    color: var(--text-dim);
  }
  .editbar span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .clearq {
    flex: none;
    min-height: 36px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1.5px solid var(--accent);
    color: var(--accent);
    font-weight: 700;
    font-size: 12px;
  }
  .clearq.confirm {
    background: var(--accent);
    color: #fff;
  }
  .summary {
    margin: 0 4px 8px;
    font-size: 12px;
    color: var(--text-faint);
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 60px;
    padding: 6px 10px 6px 6px;
    border-radius: 12px;
    background: rgba(18, 18, 24, 0.72);
    border: 1px solid rgba(255, 255, 255, 0.07);
    cursor: pointer;
    content-visibility: auto;
    contain-intrinsic-size: auto 60px;
  }
  .row:active:not(.editing) {
    background: var(--surface-3);
  }
  .row.current {
    border: 1.5px solid var(--accent);
    background: linear-gradient(90deg, rgba(255, 45, 85, 0.16), rgba(18, 18, 24, 0.8) 60%);
  }
  .row.current .t {
    color: #fff;
  }
  .row:global(.sort-dragging) {
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.7);
    background: #1d1d26;
  }
  .pos {
    width: 30px;
    flex: none;
    text-align: center;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
    display: grid;
    place-items: center;
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .t {
    font-weight: 620;
    font-size: 15.5px;
    color: rgba(255, 255, 255, 0.92);
  }
  .s {
    margin-top: 2px;
    font-size: 13px;
    color: var(--text-dim);
  }
  .dur {
    font-size: 12.5px;
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
  }
  .del {
    width: 40px;
    height: 40px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--accent);
    border: 1.5px solid rgba(255, 45, 85, 0.5);
  }
  .grip {
    width: 44px;
    height: 48px;
    flex: none;
    display: grid;
    place-items: center;
    color: var(--text-dim);
    touch-action: none;
    cursor: grab;
  }
</style>
