<script lang="ts">
  /** Tiny animated "now playing" equaliser. */
  let { active = true, size = 14 }: { active?: boolean; size?: number } = $props();
</script>

<span class="eq" class:active style:height="{size}px" style:width="{size}px" aria-hidden="true">
  <i></i><i></i><i></i>
</span>

<style>
  .eq {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    color: var(--accent);
  }
  i {
    flex: 1;
    height: 100%;
    background: currentColor;
    border-radius: 1px;
    transform-origin: bottom;
    transform: scaleY(0.3);
  }
  .active i {
    animation: b 0.9s ease-in-out infinite alternate;
  }
  .active i:nth-child(2) {
    animation-delay: -0.4s;
    animation-duration: 0.7s;
  }
  .active i:nth-child(3) {
    animation-delay: -0.2s;
    animation-duration: 1.1s;
  }
  @keyframes b {
    to {
      transform: scaleY(1);
    }
  }
</style>
