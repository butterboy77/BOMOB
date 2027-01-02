<script lang="ts">
  import { onMount } from 'svelte';
  import Background from './components/Background.svelte';
  import Header from './components/Header.svelte';
  import TabBar from './components/TabBar.svelte';
  import VolumePopup from './components/VolumePopup.svelte';
  import PlaySheet from './components/PlaySheet.svelte';
  import LinkSheet from './components/LinkSheet.svelte';
  import Toasts from './components/Toasts.svelte';
  import RoomsTab from './tabs/RoomsTab.svelte';
  import MusicTab from './tabs/MusicTab.svelte';
  import QueueTab from './tabs/QueueTab.svelte';
  import PlayingTab from './tabs/PlayingTab.svelte';
  import { isPlaying } from './lib/actions';
  import { app, connect, selectedGroup, toast } from './lib/store.svelte';
  import { spotifyUser } from './lib/api';

  onMount(() => {
    connect();
    // Returning from the Spotify sign-in page.
    const q = new URLSearchParams(location.search);
    const sp = q.get('spotify');
    if (sp) {
      history.replaceState(null, '', location.pathname);
      app.tab = 'music';
      const user = q.get('user') ?? '';
      if (sp === 'linked') {
        if (user) spotifyUser.set(user); // this phone now browses as whoever just signed in
        toast('Spotify connected');
        app.openMusic = { id: 'sp:root', title: 'Spotify' };
      } else if (sp === 'unlinked') {
        if (!user || user === spotifyUser.get()) spotifyUser.set('');
        toast('Spotify disconnected');
        app.openMusic = { id: 'sp:root', title: 'Spotify' };
      } else {
        toast(q.get('message') || 'Spotify sign-in failed', 'error');
      }
    }
  });
  const playing = $derived(isPlaying(selectedGroup()));
  const queuePane = $derived(app.wide && app.roomy && app.showQueuePane && app.tab === 'playing');
</script>

<Background {playing} />

<div class="shell" class:wide={app.wide}>
  <Header />
  <div class="body">
    {#if app.wide}
      <aside class="pane rooms-pane" aria-label="Rooms"><RoomsTab /></aside>
    {/if}
    <main>
      {#if !app.wide}
        <section class="tab" class:active={app.tab === 'rooms'} aria-hidden={app.tab !== 'rooms'}><RoomsTab /></section>
      {/if}
      <section class="tab" class:active={app.tab === 'music'} aria-hidden={app.tab !== 'music'}><MusicTab active={app.tab === 'music'} /></section>
      <section class="tab" class:active={app.tab === 'queue'} aria-hidden={app.tab !== 'queue'}><QueueTab active={app.tab === 'queue'} /></section>
      <section class="tab" class:active={app.tab === 'playing'} aria-hidden={app.tab !== 'playing'}><PlayingTab /></section>
    </main>
    {#if queuePane}
      <aside class="pane queue-pane" aria-label="Queue"><QueueTab active={true} /></aside>
    {/if}
  </div>
  <TabBar />
</div>

<VolumePopup />
<PlaySheet />
<LinkSheet />
<Toasts />

<style>
  .shell {
    /* Pinned to the visible viewport (rather than 100dvh, which some phones report wrongly
       while an app is starting), so the tab bar can never be pushed off-screen. */
    position: fixed;
    inset: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    max-width: 760px;
    margin: 0 auto;
  }
  .shell.wide {
    max-width: none;
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  main {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .pane {
    position: relative;
    flex: none;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    background: rgba(5, 5, 7, 0.45);
  }
  .rooms-pane {
    width: clamp(330px, 30vw, 400px);
    border-right: 1px solid rgba(255, 255, 255, 0.08);
  }
  .queue-pane {
    width: clamp(320px, 28vw, 400px);
    border-left: 1px solid rgba(255, 255, 255, 0.08);
    animation: pane-in 0.22s ease-out;
  }
  @keyframes pane-in {
    from {
      opacity: 0;
      transform: translateX(12px);
    }
  }
  .tab {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    display: none;
  }
  .tab.active {
    display: block;
    animation: tab-in 0.2s ease-out;
  }
  @keyframes tab-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
