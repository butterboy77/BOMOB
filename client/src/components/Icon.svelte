<script lang="ts" module>
  // 24×24 icons. `f:` prefix = filled shape, otherwise stroked.
  const ICONS: Record<string, string> = {
    play: 'f:M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z',
    pause: 'f:M7 5h3.2v14H7zM13.8 5H17v14h-3.2z',
    prev: 'f:M6 5h2.2v14H6zM19 5.9v12.2a.9.9 0 0 1-1.4.75L9.8 13.2a1.4 1.4 0 0 1 0-2.4l7.8-5.65A.9.9 0 0 1 19 5.9Z',
    next: 'f:M15.8 5H18v14h-2.2zM5 5.9v12.2a.9.9 0 0 0 1.4.75l7.8-5.65a1.4 1.4 0 0 0 0-2.4L6.4 5.15A.9.9 0 0 0 5 5.9Z',
    volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
    mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
    link: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2',
    grip: 'f:M9 5.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM9 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM9 18.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm9 0a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
    shuffle: 'M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 4.8c1.1 1.6 2.3 2.6 4.3 2.6H21M3 17h3.5c1.4 0 2.4-.5 3.3-1.4M14.2 8.4c.9-.9 1.9-1.4 3.3-1.4H21M18 4l3 3-3 3M18 14l3 3-3 3',
    repeat: 'M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3',
    edit: 'M4 20h4L19 9a2.1 2.1 0 0 0-4-4L4 16zM13.5 6.5l4 4',
    trash: 'M4 7h16M9.5 7V4.8h5V7M6.5 7l1 12.2a1 1 0 0 0 1 .8h7a1 1 0 0 0 1-.8l1-12.2M10 11v5.5M14 11v5.5',
    close: 'M6 6l12 12M18 6 6 18',
    down: 'M6 9.5l6 6 6-6',
    right: 'M9.5 6l6 6-6 6',
    back: 'M14.5 6l-6 6 6 6',
    search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 20 20',
    music: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    rooms: 'M4 5h16v4H4zM4 10.5h16v4H4zM4 16h16v3.5H4z',
    queue: 'M4 6h12M4 11h12M4 16h7M15 15.5v-5l5 2.5z',
    playing: 'M4 14v6M8 9v11M12 4v16M16 10v10M20 7v13',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    playNext: 'M4 6h10M4 11h10M4 16h6M15 14l5 3-5 3z',
    addEnd: 'M4 6h12M4 11h12M4 16h7M18 14v6M15 17h6',
    replace: 'M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3',
    folder: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
    star: 'M12 4l2.5 5.2 5.5.7-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.7z',
    radio: 'M4 9h16v11H4zM7 9l10-5M15.5 14.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M7 13h3M7 16h3',
    artist: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20a7.5 7.5 0 0 1 15 0',
    album: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
    playlist: 'M4 6h12M4 11h12M4 16h6M17 18.5a2 2 0 1 1-2-2h2V10l3-1',
    tv: 'M3.5 6h17v11h-17zM8 20h8',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.5M12 7.5v.5',
    up: 'M6 14.5l6-6 6 6',
  };
  export type IconName = keyof typeof ICONS | string;
</script>

<script lang="ts">
  let { name, size = 24, stroke = 2, class: cls = '' }: { name: IconName; size?: number; stroke?: number; class?: string } = $props();
  const def = $derived(ICONS[name] ?? '');
  const filled = $derived(def.startsWith('f:'));
  const d = $derived(filled ? def.slice(2) : def);
</script>

<svg
  class={cls}
  width={size}
  height={size}
  viewBox="0 0 24 24"
  aria-hidden="true"
  fill={filled ? 'currentColor' : 'none'}
  stroke={filled ? 'none' : 'currentColor'}
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path {d} />
</svg>
