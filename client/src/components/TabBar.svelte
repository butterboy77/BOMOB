<script lang="ts">
  import Icon from './Icon.svelte';
  import { app } from '../lib/store.svelte';
  import type { Tab } from '../lib/types';

  const TABS: { id: Tab; label: string; icon: string }[] = [
    { id: 'rooms', label: 'Rooms', icon: 'rooms' },
    { id: 'music', label: 'Music', icon: 'music' },
    { id: 'queue', label: 'Queue', icon: 'queue' },
    { id: 'playing', label: 'Playing', icon: 'playing' },
  ];
  // On a tablet held sideways ROOMS is always on screen, so it needs no tab.
  const tabs = $derived(app.wide ? TABS.filter((t) => t.id !== 'rooms') : TABS);
</script>

<nav aria-label="Sections" style:--n={tabs.length}>
  {#each tabs as t (t.id)}
    <button class:active={app.tab === t.id} aria-current={app.tab === t.id ? 'page' : undefined} onclick={() => (app.tab = t.id)}>
      <span class="bar"></span>
      <Icon name={t.icon} size={24} stroke={app.tab === t.id ? 2.3 : 1.8} />
      <span class="lbl">{t.label}</span>
    </button>
  {/each}
</nav>

<style>
  nav {
    position: relative;
    z-index: 5;
    display: grid;
    grid-template-columns: repeat(var(--n, 4), 1fr);
    height: calc(var(--tabbar-h) + var(--safe-bottom));
    padding-bottom: var(--safe-bottom);
    background: rgba(8, 8, 11, 0.94);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    border-top: 1px solid rgba(255, 255, 255, 0.1);
  }
  button {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    color: var(--text-faint);
    transition: color 0.15s;
  }
  .lbl {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .bar {
    position: absolute;
    top: -1px;
    left: 22%;
    right: 22%;
    height: 3px;
    border-radius: 0 0 3px 3px;
    background: var(--accent);
    box-shadow: 0 0 14px var(--accent-glow), 0 0 4px var(--accent);
    transform: scaleX(0);
    transition: transform 0.2s ease;
  }
  button.active {
    color: #fff;
  }
  button.active .bar {
    transform: scaleX(1);
  }
  button:active {
    background: rgba(255, 255, 255, 0.04);
  }
</style>
