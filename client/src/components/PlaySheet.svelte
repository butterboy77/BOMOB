<script lang="ts">
  /** The "what do you want to do with this?" prompt. Nothing plays until you choose. */
  import Art from './Art.svelte';
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { app, attempt, selectedGroup } from '../lib/store.svelte';
  import type { PlayAction } from '../lib/types';
  import { useBackClose } from '../lib/backstack.svelte';

  const p = $derived(app.prompt);
  const g = $derived(selectedGroup());
  let busy = $state<PlayAction | null>(null);

  const OPTIONS: { action: PlayAction; label: string; hint: string; icon: string }[] = [
    { action: 'now', label: 'Play now', hint: 'Start straight away. Your queue is kept.', icon: 'play' },
    { action: 'next', label: 'Play next', hint: 'Play after the current track.', icon: 'playNext' },
    { action: 'replace', label: 'Replace queue', hint: 'Clear the queue, then play this.', icon: 'replace' },
    { action: 'end', label: 'Add to end of queue', hint: 'Keep listening; this comes later.', icon: 'addEnd' },
  ];
  const options = $derived(p?.play.stream ? OPTIONS.filter((o) => o.action === 'now') : OPTIONS);

  const done: Record<PlayAction, string> = {
    now: 'Playing now',
    next: 'Playing next',
    replace: 'Queue replaced',
    end: 'Added to the queue',
  };

  function close() {
    if (!busy) app.prompt = null;
  }
  useBackClose(() => !!app.prompt, () => (app.prompt = null));

  async function choose(action: PlayAction) {
    if (!p || !g || busy) return;
    busy = action;
    const ok = await attempt(() => api.play(g.id, p.play, action), `${done[action]} · ${g.name}`);
    busy = null;
    if (ok !== undefined) app.prompt = null;
  }
</script>

{#if p}
  <div class="scrim" role="presentation" onclick={close}></div>
  <div class="sheet" role="dialog" aria-label="Play options for {p.title}" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && close()}>
    <div class="item">
      <Art src={p.art} size={64} radius={10} icon={p.play.stream ? 'radio' : 'music'} />
      <div class="meta">
        <div class="title">{p.title}</div>
        {#if p.subtitle}<div class="sub ellipsis">{p.subtitle}</div>{/if}
        <div class="target">
          {#if g}on <strong>{g.name}</strong>{:else}<span class="warn">{app.wide ? 'Tap a room on the left first' : 'Choose a room on the ROOMS tab first'}</span>{/if}
        </div>
      </div>
    </div>

    <div class="opts">
      {#each options as o (o.action)}
        <button class="opt" class:primary={o.action === 'now'} disabled={!g || !!busy} onclick={() => choose(o.action)}>
          <span class="ic"><Icon name={o.icon} size={22} /></span>
          <span class="txt">
            <span class="l">{busy === o.action ? 'Working…' : o.label}</span>
            <span class="h">{o.hint}</span>
          </span>
        </button>
      {/each}
    </div>

    {#if p.play.stream}
      <p class="note">Radio stations play directly, so they can't be added to the queue.</p>
    {/if}

    <button class="cancel" onclick={close} disabled={!!busy}>Cancel</button>
  </div>
{/if}

<style>
  .item {
    display: flex;
    gap: 14px;
    align-items: center;
    padding: 2px 2px 16px;
    border-bottom: 1px solid var(--border);
  }
  .meta {
    min-width: 0;
  }
  .title {
    font-size: 19px;
    font-weight: 750;
    line-height: 1.2;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .sub {
    color: var(--text-dim);
    margin-top: 2px;
    font-size: 14px;
  }
  .target {
    margin-top: 6px;
    font-size: 13px;
    color: var(--text-faint);
  }
  .target strong {
    color: var(--text);
  }
  .warn {
    color: var(--accent);
    font-weight: 600;
  }
  .opts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 16px 0 6px;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 62px;
    padding: 10px 14px;
    text-align: left;
    border-radius: 14px;
    border: 1.5px solid var(--border);
    background: var(--surface);
    transition: background 0.12s, border-color 0.12s, transform 0.08s;
  }
  .opt:active:not(:disabled) {
    transform: scale(0.985);
    background: var(--surface-3);
  }
  .opt.primary {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .opt.primary .ic {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .ic {
    width: 40px;
    height: 40px;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    border: 1.5px solid var(--border-strong);
  }
  .txt {
    display: grid;
    gap: 2px;
  }
  .l {
    font-weight: 700;
    font-size: 16px;
  }
  .h {
    font-size: 13px;
    color: var(--text-dim);
  }
  .note {
    font-size: 13px;
    color: var(--text-dim);
    margin: 6px 4px 0;
  }
  .cancel {
    margin-top: 12px;
    width: 100%;
    min-height: 50px;
    border-radius: 14px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-size: 13px;
    color: var(--text-dim);
    border: 1.5px solid var(--border);
  }
</style>
