<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    src,
    size = 56,
    radius = 10,
    icon = 'music',
    alt = '',
  }: { src?: string; size?: number | string; radius?: number; icon?: string; alt?: string } = $props();

  let failed = $state(false);
  $effect(() => {
    void src;
    failed = false;
  });
  const dim = $derived(typeof size === 'number' ? `${size}px` : size);
</script>

<div class="art" style:width={dim} style:height={dim} style:border-radius="{radius}px">
  {#if src && !failed}
    <img {src} {alt} loading="lazy" decoding="async" onerror={() => (failed = true)} />
  {:else}
    <div class="ph"><Icon name={icon} size={typeof size === 'number' ? Math.max(18, size * 0.38) : 64} stroke={1.6} /></div>
  {/if}
</div>

<style>
  .art {
    flex: none;
    overflow: hidden;
    background: linear-gradient(135deg, #1d1d27, #0e0e14);
    border: 1px solid rgba(255, 255, 255, 0.08);
    position: relative;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ph {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: rgba(255, 255, 255, 0.35);
    background:
      radial-gradient(circle at 30% 20%, rgba(255, 45, 85, 0.18), transparent 60%),
      radial-gradient(circle at 80% 90%, rgba(77, 124, 255, 0.18), transparent 60%);
  }
</style>
