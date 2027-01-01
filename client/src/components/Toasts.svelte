<script lang="ts">
  import { toasts } from '../lib/store.svelte';
</script>

<div class="toasts" aria-live="polite">
  {#each toasts as t (t.id)}
    <div class="toast" class:error={t.kind === 'error'}>{t.text}</div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(var(--tabbar-h) + var(--safe-bottom) + 14px);
    display: grid;
    justify-items: center;
    gap: 8px;
    z-index: 80;
    pointer-events: none;
    padding: 0 16px;
  }
  .toast {
    max-width: 520px;
    padding: 11px 18px;
    border-radius: 14px;
    background: rgba(28, 28, 36, 0.96);
    border: 1px solid var(--border-strong);
    font-size: 14px;
    font-weight: 600;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
    animation: pop 0.2s ease-out;
  }
  .toast.error {
    border-color: var(--accent);
    background: rgba(60, 10, 22, 0.96);
  }
  @keyframes pop {
    from {
      transform: translateY(10px);
      opacity: 0;
    }
  }
</style>
