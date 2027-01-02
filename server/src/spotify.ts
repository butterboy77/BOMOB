/**
 * Spotify browse & search via the Spotify Web API, using the user's own developer app
 * (Authorization Code + PKCE – no client secret needed).
 *
 * Playback does NOT go through Spotify Connect: we turn Spotify items into Sonos URIs so the
 * speakers play them with the Spotify account already linked in the Sonos app.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildMetadata } from './didl.js';
import { UserError } from './errors.js';
import type { BrowseItem, BrowseResult, PlayRef } from './sonos.js';

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID?.trim() || '';
// Overridable only so the test suite can point at a fake Spotify.
const ACCOUNTS_URL = process.env.SPOTIFY_ACCOUNTS_URL || 'https://accounts.spotify.com';
const API_URL = process.env.SPOTIFY_API_URL || 'https://api.spotify.com/v1';
const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const TOKEN_FILE = join(DATA_DIR, 'spotify.json');
const SCOPES = [
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-follow-read',
  'user-read-recently-played',
  'user-read-private', // the account's country, so results match what can actually play
].join(' ');

/** How the speakers know the household's Spotify account. */
export interface SonosSpotifyAccount {
  sid: number; // Sonos service id for Spotify (usually 12 on S2, 9 on older systems)
  sn: number; // the household's account serial number
  desc: string; // e.g. SA_RINCON3079_X_#Svc3079-0-Token
  source: string; // where we found it (for diagnostics)
}

interface TokenState {
  refreshToken: string;
  accessToken?: string;
  expiresAt?: number;
  user?: { id: string; name: string; country?: string };
  /** Permissions Spotify actually granted (space separated). */
  scopes?: string;
}

/** Permissions BOMOB asks for that the saved sign-in doesn't have (e.g. after an update added one). */
export function spotifyMissingScopes(): string[] {
  const tokens = cur();
  if (!tokens?.scopes) return [];
  const granted = new Set(tokens.scopes.split(/\s+/));
  return SCOPES.split(' ').filter((x) => !granted.has(x));
}

// ------------------------------------------------------------------ token storage

/**
 * Several people can connect their own Spotify account. Each phone says which one it browses
 * with (the X-Spotify-User header, set via `spotifyContext`); otherwise the first account is used.
 */
let accounts: TokenState[] = [];
try {
  const raw = JSON.parse(readFileSync(TOKEN_FILE, 'utf8'));
  // Older versions stored a single sign-in object.
  accounts = Array.isArray(raw?.accounts) ? raw.accounts : raw?.refreshToken ? [raw] : [];
} catch {
  accounts = [];
}
accounts = accounts.filter((a) => a?.refreshToken);

/** Which Spotify user the current request browses as (from the X-Spotify-User header). */
export const spotifyContext = new AsyncLocalStorage<string | undefined>();

function cur(): TokenState | undefined {
  const want = spotifyContext.getStore();
  return (want && accounts.find((a) => a.user?.id === want)) || accounts[0];
}

function saveTokens(): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(`${TOKEN_FILE}.tmp`, JSON.stringify({ accounts }, null, 2), { mode: 0o600 });
    renameSync(`${TOKEN_FILE}.tmp`, TOKEN_FILE);
  } catch (err) {
    console.error('[spotify] could not save token:', (err as Error).message);
  }
}

// ------------------------------------------------------------------ auth

const pending = new Map<string, { verifier: string; redirectUri: string; at: number }>();
const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const spotifyConfigured = () => !!CLIENT_ID;
export const spotifyLinked = () => !!CLIENT_ID && accounts.length > 0;
export const spotifyUser = () => cur()?.user;
export const spotifyAccounts = () => accounts.map((a) => ({ id: a.user?.id ?? '', name: a.user?.name ?? 'Spotify account' }));

export function spotifyLoginUrl(redirectUri: string): string {
  if (!CLIENT_ID) throw new UserError('Spotify is not set up: add SPOTIFY_CLIENT_ID to the container’s environment.');
  for (const [k, v] of pending) if (Date.now() - v.at > 10 * 60_000) pending.delete(k);
  const state = b64url(randomBytes(16));
  const verifier = b64url(randomBytes(48));
  pending.set(state, { verifier, redirectUri, at: Date.now() });
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
    // Always show Spotify's page (with its "Not you?" link) so a second person can sign in
    // instead of the browser silently reusing whoever signed in last.
    show_dialog: 'true',
  });
  return `${ACCOUNTS_URL}/authorize?${q}`;
}

async function tokenRequest(body: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in: number; scope?: string }> {
  const res = await fetch(`${ACCOUNTS_URL}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new Error(`Spotify sign-in failed: ${json.error_description || json.error || res.status}`);
  return json as unknown as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}

/** Finish sign-in; adds the account (or refreshes it if already connected) and returns its Spotify user id. */
export async function spotifyHandleCallback(code: string, state: string): Promise<string> {
  const p = pending.get(state);
  pending.delete(state);
  if (!p) throw new UserError('That Spotify sign-in link has expired. Please try again.');
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: p.redirectUri, code_verifier: p.verifier });
  if (!t.refresh_token) throw new Error('Spotify did not return a refresh token');
  const fresh: TokenState = { refreshToken: t.refresh_token, accessToken: t.access_token, expiresAt: Date.now() + t.expires_in * 1000, scopes: t.scope };
  const res = await fetch(`${API_URL}/me`, { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Spotify didn’t return the account details (${res.status})`);
  const me = (await res.json()) as { id: string; display_name?: string; country?: string };
  fresh.user = { id: me.id, name: me.display_name || me.id, country: me.country };
  const i = accounts.findIndex((a) => a.user?.id === me.id);
  if (i >= 0) accounts[i] = fresh;
  else accounts.push(fresh);
  saveTokens();
  console.log(`[spotify] linked account ${fresh.user.name} (${accounts.length} connected)`);
  return me.id;
}

/** Remove one connected account (by Spotify user id), or the current one. */
export function spotifyUnlink(userId?: string): void {
  const target = userId ? accounts.find((a) => a.user?.id === userId) : cur();
  accounts = accounts.filter((a) => a !== target);
  saveTokens();
}

async function accessToken(): Promise<string> {
  const tokens = cur();
  if (!tokens) throw new UserError('Spotify isn’t connected yet.');
  if (tokens.accessToken && (tokens.expiresAt ?? 0) - 60_000 > Date.now()) return tokens.accessToken;
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
    tokens.accessToken = t.access_token;
    tokens.expiresAt = Date.now() + t.expires_in * 1000;
    if (t.refresh_token) tokens.refreshToken = t.refresh_token;
    if (t.scope) tokens.scopes = t.scope;
    saveTokens();
    return t.access_token;
  } catch (err) {
    if (/invalid_grant|revoked/i.test((err as Error).message)) {
      spotifyUnlink(tokens.user?.id);
      throw new UserError('Spotify access was revoked or expired. Please connect Spotify again.');
    }
    throw err;
  }
}

export class SpotifyHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Spotify caps page sizes differently per endpoint (and has lowered some caps for personal developer
 * apps). Remember the largest `limit` each endpoint accepted, keyed by path with ids stripped.
 */
const limitCaps = new Map<string, number>();
const limitKey = (path: string) => path.replace(/\/[A-Za-z0-9]{22}(?=\/|$)/g, '/:id');

async function api<T>(path: string, params: Record<string, string | number> = {}, retry = true): Promise<T> {
  const cap = limitCaps.get(limitKey(path));
  if (cap && typeof params.limit === 'number' && params.limit > cap) params = { ...params, limit: cap };
  const url = new URL(`${API_URL}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(12_000),
  });
  const tokens = cur();
  if (res.status === 401 && retry && tokens) {
    tokens.accessToken = undefined;
    return api<T>(path, params, false);
  }
  if (res.status === 429 && retry) {
    const wait = Math.min(10, Number(res.headers.get('retry-after') ?? 2));
    await new Promise((r) => setTimeout(r, wait * 1000));
    return api<T>(path, params, false);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    const message = body.error?.message || `Spotify request failed (${res.status})`;
    if (res.status === 400 && /invalid limit/i.test(message) && typeof params.limit === 'number' && params.limit > 1) {
      const smaller = params.limit > 20 ? 20 : params.limit > 10 ? 10 : Math.max(1, Math.floor(params.limit / 2));
      limitCaps.set(limitKey(path), smaller);
      console.warn(`[spotify] ${limitKey(path)}: limit ${params.limit} rejected, using ${smaller}`);
      return api<T>(path, { ...params, limit: smaller }, retry);
    }
    if (res.status === 403 && /scope/i.test(message)) {
      // "Insufficient client scope": market=from_token can need a permission older sign-ins lack.
      // Retry with the account's country (or no market at all) before giving up.
      if (params.market === 'from_token') {
        const { market: _drop, ...rest } = params;
        const country = tokens?.user?.country;
        console.warn(`[spotify] ${path}: ${message}; retrying ${country ? `with market=${country}` : 'without market'}`);
        return api<T>(path, country ? { ...rest, market: country } : rest, retry);
      }
      throw new UserError(`Spotify says BOMOB is missing a permission for this (${message}). Open MUSIC → Spotify and tap “Reconnect Spotify”.`);
    }
    throw new SpotifyHttpError(res.status, message);
  }
  return (await res.json()) as T;
}

// ------------------------------------------------------------------ Spotify → Sonos

type Kind = 'track' | 'album' | 'playlist' | 'artistTopTracks';

/** Build a Sonos-playable reference for a Spotify URI (formats as used by the Sonos app). */
export function spotifyPlayRef(kind: Kind, spotifyUri: string, title: string, acct: SonosSpotifyAccount): PlayRef {
  const enc = spotifyUri.replace(/:/g, '%3a');
  const q = (flags: number) => `?sid=${acct.sid}&flags=${flags}&sn=${acct.sn}`;
  let uri: string;
  let id: string;
  let parentId = '';
  let upnpClass: string;
  switch (kind) {
    case 'track':
      uri = `x-sonos-spotify:${enc}${q(8224)}`;
      id = `00032020${enc}`;
      upnpClass = 'object.item.audioItem.musicTrack';
      break;
    case 'album':
      uri = `x-rincon-cpcontainer:1004206c${enc}${q(8300)}`;
      id = `0004206c${enc}`;
      upnpClass = 'object.container.album.musicAlbum';
      break;
    case 'playlist':
      uri = `x-rincon-cpcontainer:1006206c${enc}${q(8300)}`;
      id = `1006206c${enc}`;
      parentId = '10fe2664playlists';
      upnpClass = 'object.container.playlistContainer';
      break;
    case 'artistTopTracks':
      uri = `x-rincon-cpcontainer:100e206c${enc}${q(8300)}`;
      id = `100e206c${enc}`;
      parentId = `10052064${enc.replace('artistTopTracks', 'artist')}`;
      upnpClass = 'object.container.playlistContainer';
      break;
  }
  return { uri, meta: buildMetadata({ id, parentId, title, upnpClass, desc: acct.desc }, 'item'), stream: false, title };
}

// ------------------------------------------------------------------ Web API shapes (only what we use)

interface SImage {
  url: string;
  width?: number | null;
}
interface SArtist {
  id: string;
  name: string;
  uri: string;
  images?: SImage[];
}
interface SAlbum {
  id: string;
  name: string;
  uri: string;
  images?: SImage[];
  artists?: SArtist[];
  release_date?: string;
  total_tracks?: number;
}
interface STrack {
  id: string | null;
  name: string;
  uri: string;
  artists?: SArtist[];
  album?: SAlbum;
  is_local?: boolean;
  type?: string;
}
interface SPlaylist {
  id: string;
  name: string;
  uri: string;
  images?: SImage[] | null;
  owner?: { display_name?: string; id?: string };
  tracks?: { total?: number };
  items?: { total?: number };
}
interface Page<T> {
  items: T[];
  total: number;
  next?: string | null;
  cursors?: { after?: string | null };
}

/** Pick an image around 300px (good for lists and sheets), falling back to whatever exists. */
function img(images: SImage[] | null | undefined): string | undefined {
  if (!images?.length) return undefined;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= 250) ?? sorted[sorted.length - 1]).url;
}
const names = (a?: SArtist[]) => (a ?? []).map((x) => x.name).join(', ');

function artistItem(a: SArtist, acct?: SonosSpotifyAccount): BrowseItem {
  return {
    id: `sp:artist:${a.id}`,
    title: a.name,
    subtitle: 'Artist',
    art: img(a.images),
    kind: 'artist',
    browsable: true,
    play: acct ? spotifyPlayRef('artistTopTracks', `spotify:artistTopTracks:${a.id}`, `${a.name} – Top tracks`, acct) : undefined,
  };
}
function albumItem(a: SAlbum, acct?: SonosSpotifyAccount): BrowseItem {
  const year = a.release_date?.slice(0, 4);
  return {
    id: `sp:album:${a.id}`,
    title: a.name,
    subtitle: [names(a.artists), year].filter(Boolean).join(' · ') || undefined,
    art: img(a.images),
    kind: 'album',
    browsable: true,
    play: acct ? spotifyPlayRef('album', a.uri, a.name, acct) : undefined,
  };
}
function playlistItem(p: SPlaylist, acct?: SonosSpotifyAccount): BrowseItem {
  const count = p.tracks?.total ?? p.items?.total;
  return {
    id: `sp:playlist:${p.id}`,
    title: p.name,
    subtitle: [p.owner?.display_name ? `By ${p.owner.display_name}` : '', count != null ? `${count} tracks` : ''].filter(Boolean).join(' · ') || undefined,
    art: img(p.images),
    kind: 'playlist',
    browsable: true,
    play: acct ? spotifyPlayRef('playlist', p.uri, p.name, acct) : undefined,
  };
}
/**
 * Rows for paged lists are never dropped (so "load more" offsets stay aligned); items we
 * can't play – podcast episodes, local files, removed tracks – are shown without a play option.
 */
function trackItem(t: STrack | null | undefined, acct?: SonosSpotifyAccount, albumArt?: string): BrowseItem {
  if (!t) return { id: `sp:gone:${Math.random()}`, title: 'Unavailable track', subtitle: 'Removed from Spotify', kind: 'track', browsable: false };
  if (t.type && t.type !== 'track') {
    return { id: `sp:other:${t.uri}`, title: t.name, subtitle: 'Podcast episode (not supported yet)', kind: 'track', browsable: false };
  }
  const playable = !!t.id && !t.is_local;
  const info = [names(t.artists), t.album?.name].filter(Boolean).join(' · ');
  return {
    id: `sp:track:${t.id ?? t.uri}`,
    title: t.name,
    subtitle: t.is_local ? `Local file, can’t play via Sonos${info ? ` · ${info}` : ''}` : info || undefined,
    art: img(t.album?.images) ?? albumArt,
    kind: 'track',
    browsable: false,
    play: acct && playable ? spotifyPlayRef('track', t.uri, t.name, acct) : undefined,
  };
}
const compact = <T>(xs: (T | null)[]): T[] => xs.filter((x): x is T => x != null);

// ------------------------------------------------------------------ browse

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

const folder = (id: string, title: string, subtitle?: string): BrowseItem => ({ id, title, subtitle, kind: 'folder', browsable: true });

/** A button: either opens `href`, or switches this phone to the Spotify account `select`. */
type NoticeAction = { label: string; href?: string; confirm?: string; select?: string };
type Notice = { text: string; action?: NoticeAction; actions?: NoticeAction[] };
export interface SpotifyBrowseResult extends BrowseResult {
  /** Prominent card above the list. */
  notice?: Notice;
  /** Small, unobtrusive line below the list. */
  footer?: Notice;
}

export async function spotifyBrowse(
  id: string,
  start: number,
  count: number,
  acct: SonosSpotifyAccount | undefined,
): Promise<SpotifyBrowseResult> {
  const limit = Math.max(1, Math.min(50, count));
  const result = (title: string, items: BrowseItem[], total: number): SpotifyBrowseResult => ({ id, title, items, total, start });

  if (id === 'sp:root') {
    if (!CLIENT_ID) {
      return {
        ...result('Spotify', [], 0),
        notice: {
          text: 'Spotify isn’t set up yet. Create a free Spotify developer app, then add SPOTIFY_CLIENT_ID to docker-compose.yml (see the README).',
        },
      };
    }
    const tokens = cur();
    if (!tokens) {
      return {
        ...result('Spotify', [], 0),
        notice: {
          text: 'Connect your Spotify account to search and browse. Playback still uses the Spotify account linked in the Sonos app.',
          action: { label: 'Connect Spotify', href: '/api/spotify/login' },
        },
      };
    }
    const items = [
      folder('sp:playlists', 'Your Playlists'),
      folder('sp:albums', 'Saved Albums'),
      folder('sp:liked', 'Liked Songs'),
      folder('sp:artists', 'Followed Artists'),
      folder('sp:recent', 'Recently Played'),
    ];
    const missing = spotifyMissingScopes();
    return {
      ...result('Spotify', items, items.length),
      ...(missing.length
        ? {
            notice: {
              text: 'BOMOB needs one more Spotify permission since your last sign-in. Reconnect to enable everything.',
              action: { label: 'Reconnect Spotify', href: '/api/spotify/login' },
            },
          }
        : {}),
      footer: {
        text: `${accounts.length > 1 ? 'Browsing as' : 'Connected as'} ${tokens.user?.name ?? 'your Spotify account'}`,
        actions: [
          ...accounts
            .filter((a) => a !== tokens && a.user?.id)
            .map((a) => ({ label: `Switch to ${a.user!.name}`, select: a.user!.id })),
          { label: 'Add another account', href: '/api/spotify/login' },
          {
            label: 'Disconnect',
            href: `/api/spotify/logout?user=${encodeURIComponent(tokens.user?.id ?? '')}`,
            confirm: `Disconnect ${tokens.user?.name ?? 'this Spotify account'} from BOMOB?`,
          },
        ],
      },
    };
  }

  if (id === 'sp:playlists') {
    const page = await api<Page<SPlaylist>>('/me/playlists', { limit, offset: start });
    const items = page.items.map((p) =>
      p ? playlistItem(p, acct) : { id: `sp:gone:${Math.random()}`, title: 'Unavailable playlist', kind: 'playlist' as const, browsable: false },
    );
    return result('Your Playlists', items, page.total);
  }
  if (id === 'sp:albums') {
    const page = await api<Page<{ album: SAlbum }>>('/me/albums', { limit, offset: start, market: 'from_token' });
    return result('Saved Albums', page.items.map((i) => albumItem(i.album, acct)), page.total);
  }
  if (id === 'sp:liked') {
    const page = await api<Page<{ track: STrack }>>('/me/tracks', { limit, offset: start, market: 'from_token' });
    return result('Liked Songs', page.items.map((i) => trackItem(i.track, acct)), page.total);
  }
  if (id === 'sp:artists') {
    // Followed artists are cursor-paged; fetch them all once and slice.
    const all = await cached(`followed:${cur()?.user?.id}`, 60_000, async () => {
      const out: SArtist[] = [];
      let after: string | undefined;
      do {
        const res = await api<{ artists: Page<SArtist> }>('/me/following', { type: 'artist', limit: 50, ...(after ? { after } : {}) });
        out.push(...res.artists.items);
        after = res.artists.cursors?.after ?? undefined;
      } while (after && out.length < 1000);
      return out.sort((a, b) => a.name.localeCompare(b.name));
    });
    return result('Followed Artists', all.slice(start, start + limit).map((a) => artistItem(a, acct)), all.length);
  }
  if (id === 'sp:recent') {
    if (start > 0) return result('Recently Played', [], 0);
    const page = await api<{ items: { track: STrack }[] }>('/me/player/recently-played', { limit: 50 });
    const seen = new Set<string>();
    const tracks = page.items.map((i) => i.track).filter((t) => t?.id && !seen.has(t.id) && seen.add(t.id));
    const items = tracks.map((t) => trackItem(t, acct));
    return result('Recently Played', items, items.length);
  }

  let m = /^sp:playlist:(.+)$/.exec(id);
  if (m) {
    const pid = m[1];
    type PItem = { track?: STrack | null; item?: STrack | null };
    // Spotify exposes a playlist's tracks in a few ways, and restricts some of them for personal
    // developer apps (typically playlists you don't own). Try each before giving up.
    const attempts: (() => Promise<Page<PItem>>)[] = [
      () => api<Page<PItem>>(`/playlists/${pid}/tracks`, { limit, offset: start, market: 'from_token' }),
      () => api<Page<PItem>>(`/playlists/${pid}/items`, { limit, offset: start, market: 'from_token' }),
      async () => {
        // The playlist object itself embeds the first page of tracks.
        if (start > 0) throw new SpotifyHttpError(403, 'no paging via playlist object');
        const pl = await api<{ tracks?: Page<PItem>; items?: Page<PItem> }>(`/playlists/${pid}`, { market: 'from_token' });
        const embedded = pl.tracks ?? pl.items;
        if (!embedded?.items) throw new SpotifyHttpError(403, 'no tracks in playlist object');
        return embedded;
      },
    ];
    let page: Page<PItem> | undefined;
    for (const attempt of attempts) {
      try {
        page = await attempt();
        break;
      } catch (err) {
        if (!(err instanceof SpotifyHttpError) || (err.status !== 403 && err.status !== 404)) throw err;
      }
    }
    if (!page) {
      throw new UserError(
        'Spotify doesn’t let personal apps like BOMOB list the tracks of this playlist (usually ones you don’t own, or Spotify-made ones). You can still play it with “Play options” above.',
      );
    }
    return result('Playlist', page.items.map((i) => trackItem(i.track ?? i.item, acct)), page.total);
  }

  m = /^sp:album:(.+)$/.exec(id);
  if (m) {
    const aid = m[1];
    const album = await cached(`album:${aid}`, 300_000, () => api<SAlbum>(`/albums/${aid}`, { market: 'from_token' }));
    const page = await api<Page<STrack>>(`/albums/${aid}/tracks`, { limit, offset: start, market: 'from_token' });
    const art = img(album.images);
    return result(album.name, page.items.map((t) => trackItem({ ...t, album }, acct, art)), page.total);
  }

  m = /^sp:artist:(.+)$/.exec(id);
  if (m) {
    const aid = m[1];
    const artist = await cached(`artist:${aid}`, 300_000, () => api<SArtist>(`/artists/${aid}`));
    const offset = Math.max(0, start - 1);
    const page = await api<Page<SAlbum>>(`/artists/${aid}/albums`, { include_groups: 'album,single,compilation', limit, offset, market: 'from_token' });
    const items = page.items.map((a) => albumItem(a, acct));
    if (start === 0) {
      items.unshift({
        ...folder(`sp:artist-top:${aid}`, 'Top Tracks', `The most popular songs by ${artist.name}`),
        play: acct ? spotifyPlayRef('artistTopTracks', `spotify:artistTopTracks:${aid}`, `${artist.name} – Top tracks`, acct) : undefined,
      });
    }
    return result(artist.name, items, page.total + 1);
  }

  m = /^sp:artist-top:(.+)$/.exec(id);
  if (m) {
    const res = await api<{ tracks: STrack[] }>(`/artists/${m[1]}/top-tracks`, { market: 'from_token' });
    const items = res.tracks.map((t) => trackItem(t, acct));
    return result('Top Tracks', items, items.length);
  }

  throw new UserError('Unknown Spotify folder');
}

export async function spotifySearch(q: string, acct: SonosSpotifyAccount | undefined): Promise<{ title: string; items: BrowseItem[] }[]> {
  if (!spotifyLinked()) return [];
  const res = await api<{
    artists?: Page<SArtist | null>;
    albums?: Page<SAlbum | null>;
    tracks?: Page<STrack | null>;
    playlists?: Page<SPlaylist | null>;
  }>('/search', { q, type: 'artist,album,track,playlist', limit: 10, market: 'from_token' });
  return [
    { title: 'Spotify · Songs', items: compact(res.tracks?.items ?? []).map((t) => trackItem(t, acct)) },
    { title: 'Spotify · Artists', items: compact(res.artists?.items ?? []).map((a) => artistItem(a, acct)) },
    { title: 'Spotify · Albums', items: compact(res.albums?.items ?? []).map((a) => albumItem(a, acct)) },
    { title: 'Spotify · Playlists', items: compact(res.playlists?.items ?? []).map((p) => playlistItem(p, acct)) },
  ].filter((s) => s.items.length > 0);
}
