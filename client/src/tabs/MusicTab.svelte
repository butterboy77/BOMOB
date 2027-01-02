<script lang="ts">
  import Art from '../components/Art.svelte';
  import Icon from '../components/Icon.svelte';
  import { api, spotifyUser } from '../lib/api';
  import { app, selectedGroup } from '../lib/store.svelte';
  import { dropBack, pushBack } from '../lib/backstack.svelte';
  import { untrack } from 'svelte';
  import type { BrowseItem, BrowseResult, NoticeAction } from '../lib/types';

  interface Entry {
    id: string;
    title: string;
    item?: BrowseItem;
    result?: BrowseResult;
    loading: boolean;
    error?: string;
    scroll: number;
  }

  let { active }: { active: boolean } = $props();

  let stack = $state<Entry[]>([{ id: 'root', title: 'Music', loading: false, scroll: 0 }]);
  /** Folders opened from search results (kept separate so Back returns to the results). */
  let searchStack = $state<Entry[]>([]);
  let searchScroll = 0;
  type Filter = 'all' | 'songs' | 'artists' | 'albums' | 'playlists';
  let filter = $state<Filter>('all');
  const g = $derived(selectedGroup());

  let query = $state('');
  let searching = $state(false);
  let searchError = $state('');
  let sections = $state<{ title: string; items: BrowseItem[] }[]>([]);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let searchSeq = 0;

  let root: HTMLDivElement;

  const inSearch = $derived(query.trim().length > 0);
  const drilling = $derived(inSearch && searchStack.length > 0);
  /** The trail of folders currently on screen. */
  const trail = $derived(drilling ? searchStack : stack);
  const current = $derived(trail[trail.length - 1]);

  const FILTERS: { id: Filter; label: string; match?: RegExp }[] = [
    { id: 'all', label: 'All' },
    { id: 'songs', label: 'Songs', match: /Songs$/ },
    { id: 'artists', label: 'Artists', match: /Artists$/ },
    { id: 'albums', label: 'Albums', match: /Albums$/ },
    { id: 'playlists', label: 'Playlists', match: /Playlists$/ },
  ];
  const shownSections = $derived.by(() => {
    const f = FILTERS.find((x) => x.id === filter);
    return f?.match ? sections.filter((sec) => f.match!.test(sec.title)) : sections;
  });

  async function load(entry: Entry, more = false) {
    entry.loading = true;
    entry.error = undefined;
    try {
      const start = more && entry.result ? entry.result.items.length : 0;
      const res = await api.browse(entry.id, start);
      if (more && entry.result) entry.result.items.push(...res.items);
      else entry.result = res;
    } catch (err) {
      entry.error = (err as Error).message;
    } finally {
      entry.loading = false;
    }
  }

  // Load the root the first time the tab is shown (and retry once connected).
  $effect(() => {
    if (active && app.ready && !current.result && !current.loading && !current.error) void load(current);
  });

  // Open a requested folder (e.g. Spotify straight after signing in).
  $effect(() => {
    const req = app.openMusic;
    if (!req || !app.ready) return;
    app.openMusic = null;
    dropBack(stack.length - 1);
    while (stack.length > 1) stack.pop();
    stack.push({ id: req.id, title: req.title, loading: false, scroll: 0 });
    pushBack(onPhoneBack);
    void load(stack[stack.length - 1]);
  });

  // Run a requested search (e.g. tapping the artist in the PLAYING info panel).
  $effect(() => {
    const req = app.musicSearch;
    if (!req) return;
    app.musicSearch = null;
    untrack(() => {
      filter = req.filter;
      query = req.query;
      onSearchInput();
      restoreScroll(0);
    });
  });

  function noticeAction(a: NoticeAction) {
    if (a.confirm && !confirm(a.confirm)) return;
    if (a.select) return switchSpotify(a.select);
    if (a.href) location.href = a.href;
  }

  /** Browse Spotify as another connected account on this phone. */
  function switchSpotify(id: string) {
    spotifyUser.set(id);
    for (const e of [...stack, ...searchStack]) if (e.id.startsWith('sp:')) e.result = undefined;
    void load(current);
    if (inSearch) onSearchInput();
  }

  function scroller(): HTMLElement | null {
    return root?.closest('.tab') as HTMLElement | null;
  }

  function open(item: BrowseItem) {
    if (item.browsable) {
      const sc = scroller();
      const pos = sc?.scrollTop ?? 0;
      if (inSearch && !drilling) searchScroll = pos;
      else current.scroll = pos;
      const target = inSearch ? searchStack : stack;
      target.push({ id: item.id, title: item.title, item, loading: false, scroll: 0 });
      pushBack(onPhoneBack);
      void load(target[target.length - 1]);
      if (sc) sc.scrollTop = 0;
    } else if (item.play) {
      prompt(item);
    }
  }

  function prompt(item: BrowseItem) {
    if (!item.play) return;
    app.prompt = { title: item.title, subtitle: item.subtitle, art: item.art, play: item.play };
  }

  function restoreScroll(to: number) {
    const sc = scroller();
    requestAnimationFrame(() => sc && (sc.scrollTop = to));
  }

  /** Leave the current folder. `fromPhone` = triggered by the phone's Back button (history already rewound). */
  function back(fromPhone = false) {
    if (drilling) {
      searchStack.pop();
      if (!fromPhone) dropBack(1);
      restoreScroll(searchStack.length ? searchStack[searchStack.length - 1].scroll : searchScroll);
      return;
    }
    if (stack.length <= 1) return;
    stack.pop();
    if (!fromPhone) dropBack(1);
    restoreScroll(stack[stack.length - 1].scroll);
  }

  /** The phone's Back button, for a folder step registered in open(). */
  function onPhoneBack() {
    if (app.tab !== 'music') {
      // Back from another tab first returns to where you were in MUSIC.
      app.tab = 'music';
      pushBack(onPhoneBack);
      return;
    }
    if (inSearch && !drilling) {
      // Search results are showing over a browse folder: close the search first.
      query = '';
      onSearchInput();
      pushBack(onPhoneBack);
      return;
    }
    back(true);
  }

  /** Jump to a breadcrumb. While drilling from search, index -1 means "back to the results". */
  function goto(index: number) {
    if (drilling) {
      dropBack(searchStack.length - (index + 1));
      while (searchStack.length > index + 1) searchStack.pop();
      restoreScroll(searchStack.length ? searchStack[searchStack.length - 1].scroll : searchScroll);
      return;
    }
    dropBack(stack.length - (index + 1));
    while (stack.length > index + 1) stack.pop();
  }

  function onSearchInput() {
    clearTimeout(searchTimer);
    if (searchStack.length) {
      dropBack(searchStack.length);
      searchStack = []; // a new search shows its results
    }
    const q = query.trim();
    if (!q) {
      sections = [];
      searching = false;
      return;
    }
    searching = true;
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      try {
        const res = await api.search(q);
        if (seq !== searchSeq) return;
        sections = res.sections;
        searchError = '';
      } catch (err) {
        if (seq === searchSeq) searchError = (err as Error).message;
      } finally {
        if (seq === searchSeq) searching = false;
      }
    }, 350);
  }

  function clearSearch() {
    query = '';
    onSearchInput();
  }

  // Infinite scrolling for long lists (e.g. all songs).
  function sentinel(node: HTMLElement) {
    const io = new IntersectionObserver((entries) => {
      const e = current;
      if (entries[0]?.isIntersecting && e.result && !e.loading && e.result.items.length < e.result.total) void load(e, true);
    }, { rootMargin: '400px' });
    io.observe(node);
    return { destroy: () => io.disconnect() };
  }

  const KIND_ICON: Record<string, string> = {
    folder: 'folder',
    artist: 'artist',
    album: 'album',
    playlist: 'playlist',
    genre: 'folder',
    track: 'music',
    favorite: 'star',
    station: 'radio',
  };
</script>

{#snippet row(item: BrowseItem)}
  <div class="row" role="button" tabindex="0" onclick={() => open(item)} onkeydown={(e) => e.key === 'Enter' && open(item)}>
    {#if item.art || !['folder', 'genre'].includes(item.kind)}
      <Art src={item.art} size={52} radius={item.kind === 'artist' ? 26 : 8} icon={KIND_ICON[item.kind]} />
    {:else}
      <div class="folder-ic"><Icon name={KIND_ICON[item.kind]} size={24} stroke={1.7} /></div>
    {/if}
    <div class="txt">
      <div class="t clamp2">{item.title}</div>
      {#if item.subtitle}<div class="s ellipsis">{item.subtitle}</div>{/if}
    </div>
    {#if item.play}
      <button class="opts" aria-label="Play options for {item.title}" onclick={(e) => (e.stopPropagation(), prompt(item))}>
        <Icon name="play" size={16} />
      </button>
    {/if}
    {#if item.browsable}
      <span class="chev"><Icon name="right" size={20} /></span>
    {/if}
  </div>
{/snippet}

<div class="music" bind:this={root}>
  <div class="searchbar">
    <div class="field">
      <Icon name="search" size={20} />
      <input
        type="search"
        placeholder="Search Spotify, favorites & library"
        bind:value={query}
        oninput={onSearchInput}
        enterkeyhint="search"
        autocomplete="off"
        spellcheck="false"
      />
      {#if query}
        <button class="clear" aria-label="Clear search" onclick={clearSearch}><Icon name="close" size={18} /></button>
      {/if}
    </div>
    {#if inSearch && !drilling}
      <div class="filters" role="tablist" aria-label="Filter results">
        {#each FILTERS as f (f.id)}
          <button class="chip" class:on={filter === f.id} role="tab" aria-selected={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
        {/each}
      </div>
    {/if}
  </div>

  {#if !g}
    <button class="notice" onclick={() => { if (!app.wide) app.tab = 'rooms'; }}>
      <Icon name="rooms" size={20} /> {app.wide ? 'Tap a room on the left' : 'Choose a room on the ROOMS tab'} before playing anything
    </button>
  {/if}

  {#if inSearch && !drilling}
    <!-- SEARCH RESULTS -->
    {#if searching && sections.length === 0}
      <div class="empty">Searching…</div>
    {:else if searchError}
      <div class="empty">{searchError}</div>
    {:else if sections.length === 0}
      <div class="empty"><h3>No matches</h3><p>Nothing in your favorites, playlists or library matches “{query}”.</p></div>
    {:else if shownSections.length === 0}
      <div class="empty">No {filter} match “{query}”.</div>
    {:else}
      {#each shownSections as sec (sec.title)}
        <h4 class="section">{sec.title}</h4>
        <div class="list">
          {#each sec.items as item (item.id)}{@render row(item)}{/each}
        </div>
      {/each}
    {/if}
  {:else}
    <!-- BROWSE -->
    {#if drilling || stack.length > 1}
      <div class="nav">
        <button class="back" onclick={() => back()} aria-label="Back"><Icon name="back" size={22} /></button>
        <div class="crumbs ellipsis">
          {#if drilling}
            <button class="crumb" onclick={() => goto(-1)}>Search results</button>
          {/if}
          {#each trail as s, i}
            {#if i > 0 || drilling}<span class="sep">/</span>{/if}
            {#if i < trail.length - 1}
              <button class="crumb" onclick={() => goto(i)}>{s.title}</button>
            {:else}
              <span class="crumb cur">{s.title}</span>
            {/if}
          {/each}
        </div>
      </div>
    {/if}

    {#if current.item?.play}
      <div class="hero">
        <Art src={current.item.art} size={104} radius={12} icon={KIND_ICON[current.item.kind]} />
        <div class="htxt">
          <div class="eyebrow">{current.item.kind}</div>
          <h2>{current.item.title}</h2>
          {#if current.item.subtitle}<div class="s">{current.item.subtitle}</div>{/if}
          <button class="hero-play" onclick={() => prompt(current.item!)}>
            <Icon name="play" size={16} /> Play options…
          </button>
        </div>
      </div>
    {:else if drilling || stack.length > 1}
      <h2 class="title">{current.title}</h2>
    {/if}

    {#if current.result?.notice}
      <div class="notice-card">
        <p>{current.result.notice.text}</p>
        {#if current.result.notice.action}
          {@const a = current.result.notice.action}
          <button class="pill" class:on={!a.confirm} onclick={() => noticeAction(a)}>{a.label}</button>
        {/if}
      </div>
    {/if}

    {#if current.error}
      <div class="empty"><h3>Couldn't load this</h3><p>{current.error}</p><button class="pill" onclick={() => load(current)}>Try again</button></div>
    {:else if current.result}
      {#if current.result.items.length === 0}
        {#if !current.result.notice}<div class="empty">Nothing here yet.</div>{/if}
      {:else}
        {#if current.result.total > 20}<div class="count">{current.result.total} items</div>{/if}
        <div class="list">
          {#each current.result.items as item, i (item.id + ':' + i)}{@render row(item)}{/each}
        </div>
        {#if current.result.items.length < current.result.total}
          <div class="more" use:sentinel>{current.loading ? 'Loading more…' : ''}</div>
        {/if}
      {/if}
      {#if current.result.footer}
        <div class="footer">
          <span>{current.result.footer.text}</span>
          {#each [...(current.result.footer.action ? [current.result.footer.action] : []), ...(current.result.footer.actions ?? [])] as fa (fa.label)}
            <span aria-hidden="true">·</span>
            <button class="footer-link" onclick={() => noticeAction(fa)}>{fa.label}</button>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="empty">{app.ready ? 'Loading…' : 'Waiting for speakers…'}</div>
    {/if}
  {/if}
</div>

<style>
  .music {
    padding: 0 14px 28px;
  }
  .searchbar {
    position: sticky;
    top: 0;
    z-index: 3;
    padding: 12px 0 10px;
    background: linear-gradient(to bottom, rgba(5, 5, 7, 0.97) 75%, transparent);
  }
  .field {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    padding: 0 8px 0 14px;
    border-radius: 14px;
    border: 1.5px solid var(--border-strong);
    background: rgba(20, 20, 26, 0.9);
    color: var(--text-dim);
  }
  .field:focus-within {
    border-color: var(--accent);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    outline: none;
    background: transparent;
    font-size: 16px;
    color: var(--text);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border-radius: 50%;
  }
  .filters {
    display: flex;
    gap: 6px;
    margin-top: 10px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .filters::-webkit-scrollbar {
    display: none;
  }
  .chip {
    flex: 1 0 auto;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1.5px solid var(--border-strong);
    font-size: 13px;
    font-weight: 700;
    color: var(--text-dim);
  }
  .chip.on {
    background: #fff;
    border-color: #fff;
    color: #000;
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 12px 14px;
    margin-bottom: 10px;
    border-radius: 12px;
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    font-size: 14px;
    font-weight: 600;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .back {
    width: 44px;
    height: 44px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1.5px solid var(--border-strong);
  }
  .crumbs {
    font-size: 13px;
    color: var(--text-faint);
  }
  .crumb {
    font-size: 13px;
    color: var(--text-dim);
    padding: 6px 2px;
  }
  .crumb.cur {
    color: var(--text);
    font-weight: 650;
  }
  .sep {
    margin: 0 4px;
  }
  .title {
    overflow-wrap: anywhere;
    margin: 6px 4px 12px;
    font-size: 24px;
    font-weight: 800;
  }
  .hero {
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 14px;
    margin-bottom: 14px;
    border-radius: var(--radius);
    background: rgba(18, 18, 24, 0.82);
    border: 1px solid var(--border);
  }
  .htxt {
    min-width: 0;
  }
  .hero h2 {
    overflow-wrap: anywhere;
    margin: 2px 0;
    font-size: 21px;
    line-height: 1.15;
  }
  .hero .s {
    color: var(--text-dim);
    font-size: 14px;
  }
  .hero-play {
    margin-top: 10px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    padding: 0 16px;
    border-radius: 999px;
    border: 1.5px solid var(--accent);
    background: var(--accent-soft);
    font-weight: 700;
    font-size: 14px;
  }
  .notice-card {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 14px 16px;
    margin-bottom: 12px;
    border-radius: var(--radius);
    background: rgba(18, 18, 24, 0.85);
    border: 1px solid var(--border-strong);
  }
  .notice-card p {
    margin: 0;
    flex: 1 1 220px;
    font-size: 14px;
    color: var(--text-dim);
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 40px;
    font-size: 12px;
    color: var(--text-faint);
  }
  .footer-link {
    font-size: 12px;
    color: var(--text-faint);
    text-decoration: underline;
    text-underline-offset: 3px;
    padding: 8px 4px;
  }
  .count {
    margin: 0 4px 8px;
    font-size: 12px;
    color: var(--text-faint);
  }
  .section {
    margin: 18px 4px 8px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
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
    gap: 12px;
    min-height: 66px;
    min-width: 0;
    padding: 7px 8px 7px 7px;
    border-radius: 12px;
    background: rgba(18, 18, 24, 0.7);
    border: 1px solid rgba(255, 255, 255, 0.07);
    cursor: pointer;
    content-visibility: auto;
    contain-intrinsic-size: auto 66px;
    transition: background 0.12s;
  }
  .row:active {
    background: var(--surface-3);
  }
  .folder-ic {
    width: 52px;
    height: 52px;
    flex: none;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: var(--surface-2);
    color: var(--text-dim);
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .t {
    font-weight: 650;
    font-size: 16px;
  }
  .s {
    margin-top: 2px;
    font-size: 13.5px;
    color: var(--text-dim);
  }
  .opts {
    width: 40px;
    height: 40px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1.5px solid var(--border-strong);
    padding-left: 2px;
  }
  .opts:active {
    background: var(--accent);
    border-color: var(--accent);
  }
  .chev {
    color: var(--text-faint);
    display: grid;
  }
  .more {
    height: 60px;
    display: grid;
    place-items: center;
    color: var(--text-faint);
    font-size: 13px;
  }
</style>
