/** Global app state (Svelte 5 runes) + live connection to the bridge. */
import type { GroupState, PlayRef, Snapshot, Tab } from './types';

export interface PlayPrompt {
  title: string;
  subtitle?: string;
  art?: string;
  play: PlayRef;
}

const SELECTED_KEY = 'bomob.selected';

export const app = $state({
  connected: false,
  ready: false,
  status: 'Connecting…',
  groups: [] as GroupState[],
  rooms: [] as { id: string; name: string }[],
  receivedAt: Date.now(),
  /** Group id (= coordinator UUID) of the selected room/group. */
  selectedId: (typeof localStorage !== 'undefined' && localStorage.getItem(SELECTED_KEY)) || null as string | null,
  tab: 'rooms' as Tab,
  /** Group whose volume pop-up is open. */
  volumeFor: null as string | null,
  /** Group whose "link rooms" sheet is open. */
  linkFor: null as string | null,
  /** Item awaiting a Play now / Play next / Replace / Add choice. */
  prompt: null as PlayPrompt | null,
  /** A MUSIC folder to open as soon as the tab is ready (e.g. Spotify after signing in). */
  openMusic: null as { id: string; title: string } | null,
  /** A search to run on the MUSIC tab (e.g. tapping the artist in the PLAYING info panel). */
  musicSearch: null as { query: string; filter: 'all' | 'songs' | 'artists' | 'albums' | 'playlists' } | null,
  /** Tablet held sideways: ROOMS becomes a permanent left column. */
  wide: false,
  /** …and wide enough for the queue as a right-hand column beside PLAYING. */
  roomy: false,
  /** The user's choice for that queue column (remembered per device). */
  showQueuePane: typeof localStorage === 'undefined' || localStorage.getItem('bomob.queuePane') !== '0',
});

export function setQueuePane(on: boolean): void {
  app.showQueuePane = on;
  localStorage.setItem('bomob.queuePane', on ? '1' : '0');
}

// Layout: a tablet-sized screen in landscape (the min-height keeps big phones held sideways out).
if (typeof window !== 'undefined' && window.matchMedia) {
  const wideQ = window.matchMedia('(orientation: landscape) and (min-width: 800px) and (min-height: 480px)');
  const roomyQ = window.matchMedia('(orientation: landscape) and (min-width: 1100px) and (min-height: 480px)');
  const update = () => {
    app.wide = wideQ.matches;
    app.roomy = roomyQ.matches;
    if (app.wide && app.tab === 'rooms') app.tab = 'playing'; // ROOMS is always visible there
  };
  wideQ.addEventListener('change', update);
  roomyQ.addEventListener('change', update);
  update();
}

/** A ticking clock for progress bars. */
export const clock = $state({ now: Date.now() });
setInterval(() => (clock.now = Date.now()), 500);

export function selectGroup(id: string): void {
  app.selectedId = id;
  localStorage.setItem(SELECTED_KEY, id);
}

export function selectedGroup(): GroupState | undefined {
  return app.groups.find((g) => g.id === app.selectedId);
}

export function groupById(id: string | null): GroupState | undefined {
  return id ? app.groups.find((g) => g.id === id) : undefined;
}

/** Position extrapolated from the last server update. */
export function livePosition(g: GroupState, now: number): number {
  if (g.state !== 'PLAYING') return g.position;
  const pos = g.position + (now - app.receivedAt) / 1000;
  return g.duration ? Math.min(g.duration, pos) : pos;
}

/** Optimistically patch a group until the next server update arrives. */
export function patchGroup(id: string, patch: Partial<GroupState>): void {
  const g = app.groups.find((x) => x.id === id);
  if (g) Object.assign(g, patch);
}

// --------------------------------------------------------------- toasts

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}
export const toasts = $state<Toast[]>([]);
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const t = { id: ++toastId, text, kind };
  toasts.push(t);
  setTimeout(() => {
    const i = toasts.findIndex((x) => x.id === t.id);
    if (i >= 0) toasts.splice(i, 1);
  }, kind === 'error' ? 4500 : 2600);
}

/** Run an API call, surfacing failures as a toast. */
export async function attempt<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const out = await fn();
    if (success) toast(success);
    return out;
  } catch (err) {
    toast((err as Error).message || 'Something went wrong', 'error');
    return undefined;
  }
}

// --------------------------------------------------------------- live connection

function applySnapshot(s: Snapshot): void {
  const previous = app.groups.find((g) => g.id === app.selectedId);
  app.ready = s.ready;
  app.status = s.status;
  app.groups = s.groups;
  app.rooms = s.rooms;
  app.receivedAt = Date.now();

  // Keep the selection sensible when groups change (grouping changes the group id).
  if (app.selectedId && !s.groups.some((g) => g.id === app.selectedId)) {
    const anchor = previous?.members.map((m) => m.id) ?? [app.selectedId];
    const match = s.groups.find((g) => g.members.some((m) => anchor.includes(m.id)));
    if (match) selectGroup(match.id);
  }
  if (!app.selectedId && s.groups.length === 1) selectGroup(s.groups[0].id);
}

let ws: WebSocket | null = null;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let offlineTimer: ReturnType<typeof setTimeout> | undefined;
let lastMessage = 0;
let hiddenAt = 0;

const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

function setConnected(on: boolean): void {
  clearTimeout(offlineTimer);
  if (on) app.connected = true;
  // Don't flash "Offline" for brief blips; only show it if reconnecting takes a while.
  else offlineTimer = setTimeout(() => (app.connected = false), 4000);
}

/** Throw away the current socket (which may be a silently-dead "zombie") and connect afresh. */
function reconnectNow(): void {
  retry = 0;
  const old = ws;
  ws = null;
  if (old) {
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close();
    } catch {
      /* ignore */
    }
  }
  connect();
}

/** Pull a fresh snapshot over plain HTTP, so the screen is current even before the socket is back. */
function refreshState(): void {
  fetch('/api/state')
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => s && applySnapshot(s))
    .catch(() => undefined);
}

export function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(retryTimer);
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const sock = new WebSocket(url);
  ws = sock;
  // Connection attempts made right after a phone wakes up can hang; give up quickly and retry.
  const openTimeout = setTimeout(() => {
    if (ws === sock && sock.readyState === WebSocket.CONNECTING) sock.close();
  }, 5000);
  sock.onopen = () => {
    clearTimeout(openTimeout);
    retry = 0;
    lastMessage = Date.now();
    setConnected(true);
  };
  sock.onmessage = (ev) => {
    lastMessage = Date.now();
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'state') applySnapshot(msg.data);
    } catch {
      /* ignore malformed */
    }
  };
  sock.onclose = () => {
    clearTimeout(openTimeout);
    if (ws !== sock) return;
    ws = null;
    setConnected(false);
    retry = Math.min(retry + 1, 5);
    // Retry quickly while someone is looking at the app; lazily in the background.
    const delay = visible() ? Math.min(3000, 250 * 2 ** (retry - 1)) : 15000;
    retryTimer = setTimeout(connect, delay);
  };
  sock.onerror = () => sock.close();
}

if (typeof document !== 'undefined') {
  // Heartbeat: the bridge answers "ping" with "pong". If nothing has arrived for a while, the
  // socket is dead even if the browser still claims it's open, so replace it.
  setInterval(() => {
    if (!visible()) return;
    if (ws?.readyState === WebSocket.OPEN) {
      if (Date.now() - lastMessage > 16000) reconnectNow();
      else ws.send('ping');
    } else if (!ws) {
      connect();
    }
  }, 10000);

  // Phones freeze sockets in the background. Coming back: refresh immediately and start a fresh
  // connection rather than trusting the old one.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    refreshState();
    if (Date.now() - hiddenAt > 2000 || ws?.readyState !== WebSocket.OPEN) reconnectNow();
    else ws.send('ping');
  });
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) {
      refreshState();
      reconnectNow();
    }
  });
  window.addEventListener('online', () => {
    refreshState();
    reconnectNow();
  });
}
