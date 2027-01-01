<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import VolumeSlider from './VolumeSlider.svelte';
  import { api } from '../lib/api';
  import { app, attempt, groupById } from '../lib/store.svelte';
  import { VOLUME_POPUP_TIMEOUT } from '../lib/config';
  import { useBackClose } from '../lib/backstack.svelte';

  const g = $derived(groupById(app.volumeFor));
  const isGroup = $derived((g?.members.length ?? 0) > 1);

  let resetKey = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function close() {
    clearTimeout(timer);
    app.volumeFor = null;
  }
  useBackClose(() => !!app.volumeFor, close);
  function poke() {
    resetKey++;
    clearTimeout(timer);
    timer = setTimeout(close, VOLUME_POPUP_TIMEOUT * 1000);
  }

  $effect(() => {
    if (app.volumeFor) untrack(poke);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    if (app.volumeFor && !g) close(); // group vanished (e.g. regrouped)
  });

  function setGroup(volume: number) {
    if (!g) return;
    void attempt(() => api.groupVolume(g.id, { volume }));
  }
  function setRoom(id: string, volume: number) {
    void attempt(() => api.roomVolume(id, { volume }));
  }
  function toggleGroupMute() {
    if (!g) return;
    poke();
    const muted = !g.muted;
    g.muted = muted;
    void attempt(() => api.groupVolume(g.id, { muted }));
  }
  function toggleRoomMute(id: string) {
    poke();
    const m = g?.members.find((x) => x.id === id);
    if (!m) return;
    m.muted = !m.muted;
    void attempt(() => api.roomVolume(id, { muted: m.muted }));
  }
</script>

{#if g}
  <div class="scrim" role="presentation" onclick={close}></div>
  <div
    class="sheet vol"
    role="dialog"
    aria-label="Volume for {g.name}"
    tabindex="-1"
    onpointerdown={poke}
    onkeydown={(e) => (e.key === 'Escape' ? close() : poke())}
  >
    <div class="head">
      <div>
        <div class="eyebrow">Volume</div>
        <h2 class="ellipsis">{g.name}</h2>
      </div>
      <button class="icon-btn close" aria-label="Close volume" onclick={close}><Icon name="close" /></button>
    </div>

    {#if isGroup}
      <section class="block group">
        <div class="row-head">
          <span class="label">All rooms in this group</span>
          <button class="icon-btn mute" class:on={g.muted} aria-label={g.muted ? 'Unmute group' : 'Mute group'} onclick={toggleGroupMute}>
            <Icon name={g.muted ? 'mute' : 'volume'} size={22} />
          </button>
        </div>
        <VolumeSlider value={g.volume} muted={g.muted} label="Group volume" onchange={setGroup} oninteract={poke} />
      </section>
      <div class="divider"><span class="eyebrow">Individual rooms</span></div>
    {/if}

    {#each g.members as m (m.id)}
      <section class="block">
        <div class="row-head">
          <span class="label">{m.name}</span>
          <button class="icon-btn mute" class:on={m.muted} aria-label={m.muted ? `Unmute ${m.name}` : `Mute ${m.name}`} onclick={() => toggleRoomMute(m.id)}>
            <Icon name={m.muted ? 'mute' : 'volume'} size={22} />
          </button>
        </div>
        <VolumeSlider value={m.volume} muted={m.muted} label="{m.name} volume" onchange={(v) => setRoom(m.id, v)} oninteract={poke} />
      </section>
    {/each}

    {#key resetKey}
      <div class="countdown" style:animation-duration="{VOLUME_POPUP_TIMEOUT}s" title="Closes automatically"></div>
    {/key}
  </div>
{/if}

<style>
  .vol {
    padding-bottom: calc(26px + var(--safe-bottom));
    overflow: hidden auto;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 8px;
  }
  h2 {
    margin: 2px 0 0;
    font-size: 22px;
    font-weight: 750;
  }
  .close {
    border: 1.5px solid var(--border-strong);
    flex: none;
  }
  .block {
    padding: 10px 0 6px;
  }
  .block.group {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 10px 12px 8px;
    margin-top: 6px;
  }
  .row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .label {
    font-weight: 650;
    font-size: 16px;
  }
  .mute {
    color: var(--text-dim);
  }
  .mute.on {
    color: var(--accent);
  }
  .divider {
    margin: 16px 0 2px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .divider::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border);
  }
  .countdown {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 4px;
    width: 100%;
    background: linear-gradient(90deg, var(--spec-5), var(--spec-6), var(--accent));
    transform-origin: left;
    animation: drain linear forwards;
    box-shadow: 0 0 10px var(--accent-glow);
  }
  @keyframes drain {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }
</style>
