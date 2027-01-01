<script lang="ts">
  import { app, selectedGroup } from '../lib/store.svelte';

  const g = $derived(selectedGroup());
  const memberNames = $derived(g && g.members.length > 1 ? g.members.map((m) => m.name).join(' · ') : '');
</script>

<header>
  <div class="inner">
    <div class="who">
      <h1 class="ellipsis">{g ? g.name : 'Choose a room'}</h1>
      {#if memberNames}<div class="members ellipsis">{memberNames}</div>{/if}
    </div>
    <div class="status" class:ok={app.connected && app.ready} title={app.connected ? app.status : 'Bridge offline'}>
      <span class="dot"></span>
      <span class="txt">{app.connected ? (app.ready ? 'Live' : 'Searching') : 'Offline'}</span>
    </div>
  </div>
  {#if !app.connected}
    <div class="banner">Can't reach the BOMOB bridge. Reconnecting…</div>
  {:else if !app.ready}
    <div class="banner soft">{app.status}</div>
  {/if}
</header>

<style>
  header {
    position: relative;
    z-index: 5;
    padding: calc(var(--safe-top) + 8px) 18px 8px;
    background: linear-gradient(to bottom, rgba(5, 5, 7, 0.96) 60%, rgba(5, 5, 7, 0.75));
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  }
  .inner {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
  }
  .who {
    flex: 1;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1.1;
  }
  .members {
    margin-top: 3px;
    font-size: 13px;
    color: var(--text-dim);
  }
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--accent);
    flex: none;
  }
  .status.ok {
    color: var(--text-dim);
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
  }
  .status.ok .dot {
    background: #2ee59d;
    box-shadow: 0 0 8px #2ee59d;
  }
  .banner {
    margin-top: 8px;
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    font-size: 13px;
    font-weight: 600;
  }
  .banner.soft {
    background: var(--surface);
    border-color: var(--border);
    color: var(--text-dim);
  }
</style>
