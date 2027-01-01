<script lang="ts">
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { api } from '../lib/api';
  import { app, attempt, groupById } from '../lib/store.svelte';
  import { useBackClose } from '../lib/backstack.svelte';

  const g = $derived(groupById(app.linkFor));
  let checked = $state<string[]>([]);
  let busy = $state(false);

  // Initialise the checkboxes each time the sheet opens.
  $effect(() => {
    const id = app.linkFor;
    untrack(() => {
      checked = id ? (groupById(id)?.members.map((m) => m.id) ?? []) : [];
    });
  });

  function groupOf(roomId: string) {
    return app.groups.find((x) => x.members.some((m) => m.id === roomId));
  }
  function toggle(id: string) {
    checked = checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id];
  }
  function close() {
    if (!busy) app.linkFor = null;
  }
  useBackClose(() => !!app.linkFor, () => (app.linkFor = null));
  const unchanged = $derived(
    !!g && checked.length === g.members.length && g.members.every((m) => checked.includes(m.id)),
  );

  async function apply() {
    if (!g || checked.length === 0) return;
    if (unchanged) return close();
    busy = true;
    const ok = await attempt(() => api.setMembers(g.id, checked), 'Rooms updated');
    busy = false;
    if (ok !== undefined) app.linkFor = null;
  }
</script>

{#if g}
  <div class="scrim" role="presentation" onclick={close}></div>
  <div class="sheet" role="dialog" aria-label="Group rooms" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && close()}>
    <div class="head">
      <div>
        <div class="eyebrow">Group rooms</div>
        <h2>Play together with {g.members[0]?.name}</h2>
      </div>
      <button class="icon-btn x" aria-label="Close" onclick={close}><Icon name="close" /></button>
    </div>
    <p class="hint">Tick the rooms that should play the same music. Untick a room to take it out of the group.</p>

    <div class="list">
      {#each app.rooms as r (r.id)}
        {@const other = groupOf(r.id)}
        {@const on = checked.includes(r.id)}
        <button class="room" class:on onclick={() => toggle(r.id)} disabled={busy} role="checkbox" aria-checked={on}>
          <span class="box">{#if on}<Icon name="check" size={18} stroke={3} />{/if}</span>
          <span class="nm">
            <span class="n">{r.name}</span>
            {#if other && other.id !== g.id}
              <span class="s">Currently {other.members.length > 1 ? `grouped in ${other.name}` : 'on its own'}</span>
            {:else if other && other.id === g.id && r.id === g.coordinatorId && g.members.length > 1}
              <span class="s">Group leader: the music comes from here</span>
            {/if}
          </span>
        </button>
      {/each}
    </div>

    <div class="actions">
      <button class="pill" onclick={() => (checked = [g.coordinatorId])} disabled={busy}>Just this room</button>
      <button class="pill" onclick={() => (checked = app.rooms.map((r) => r.id))} disabled={busy}>All rooms</button>
    </div>
    <button class="apply" onclick={apply} disabled={busy || checked.length === 0}>
      {busy ? 'Updating…' : unchanged ? 'Done' : 'Apply'}
    </button>
  </div>
{/if}

<style>
  .head {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: center;
  }
  h2 {
    margin: 2px 0 0;
    font-size: 20px;
  }
  .x {
    border: 1.5px solid var(--border-strong);
    flex: none;
  }
  .hint {
    color: var(--text-dim);
    font-size: 14px;
    margin: 8px 0 14px;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .room {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 58px;
    padding: 8px 14px;
    border-radius: 14px;
    border: 1.5px solid var(--border);
    background: var(--surface);
    text-align: left;
    transition: border-color 0.12s, background 0.12s;
  }
  .room.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .box {
    width: 28px;
    height: 28px;
    flex: none;
    border-radius: 8px;
    border: 2px solid var(--border-strong);
    display: grid;
    place-items: center;
  }
  .on .box {
    background: var(--accent);
    border-color: var(--accent);
  }
  .nm {
    display: grid;
  }
  .n {
    font-weight: 650;
    font-size: 17px;
  }
  .s {
    font-size: 13px;
    color: var(--text-dim);
  }
  .actions {
    display: flex;
    gap: 10px;
    margin-top: 14px;
  }
  .actions .pill {
    flex: 1;
  }
  .apply {
    margin-top: 12px;
    width: 100%;
    min-height: 52px;
    border-radius: 14px;
    background: #fff;
    color: #000;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-size: 14px;
  }
</style>
