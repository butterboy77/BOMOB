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
});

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

export function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(retryTimer);
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    app.connected = true;
  };
  sock.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'state') applySnapshot(msg.data);
    } catch {
      /* ignore malformed */
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    app.connected = false;
    ws = null;
    retry = Math.min(retry + 1, 6);
    retryTimer = setTimeout(connect, 500 * 2 ** (retry - 1));
  };
  sock.onerror = () => sock.close();
}

// Phones suspend sockets in the background; reconnect immediately when we come back.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      retry = 0;
      connect();
    }
  });
}
