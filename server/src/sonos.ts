/**
 * SonosSystem – discovers the household, tracks groups/rooms/now-playing state,
 * and exposes high level commands used by the HTTP API.
 *
 * State is kept fresh by UPnP event subscriptions (instant) plus a light poll (fallback).
 */
import { EventEmitter } from 'node:events';
import { XMLParser } from 'fast-xml-parser';
import { SonosDevice, SonosDeviceDiscovery } from '@svrooij/sonos';
import { soap, SonosSoapError } from './soap.js';
import { buildMetadata, DidlObject, formatTime, parseDidl, parseDidlSingle, parseTime } from './didl.js';
import { getSettings, saveSettings } from './store.js';
import { UserError } from './errors.js';
import { describeError, MusicServices } from './musicservices.js';
import {
  SonosSpotifyAccount,
  spotifyBrowse,
  spotifyConfigured,
  spotifyAccounts,
  spotifyLinked,
  spotifySearch,
  spotifyUser,
} from './spotify.js';

export { UserError };

// ---------------------------------------------------------------- types shared with the client

export interface TrackInfo {
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  art?: string; // browser-loadable URL
  year?: string;
  genre?: string;
  trackNumber?: number;
  duration?: number;
  station?: string;
  service?: string;
}

export interface RoomState {
  id: string;
  name: string;
  volume: number;
  muted: boolean;
}

export type Source = 'queue' | 'stream' | 'tv' | 'linein' | 'connect' | 'none';
export type Repeat = 'none' | 'all' | 'one';

export interface GroupState {
  id: string; // coordinator UUID
  name: string;
  coordinatorId: string;
  members: RoomState[];
  volume: number;
  muted: boolean;
  state: 'PLAYING' | 'PAUSED' | 'STOPPED' | 'TRANSITIONING';
  source: Source;
  track: TrackInfo | null;
  next: TrackInfo | null;
  position: number;
  duration: number;
  trackNumber: number;
  queueLength: number;
  queueVersion: string;
  shuffle: boolean;
  repeat: Repeat;
  canSkip: boolean;
  canSeek: boolean;
  canPause: boolean;
}

export interface PlayRef {
  uri: string;
  meta: string;
  stream: boolean;
  title: string;
  /** For Sonos music-service items: lets us fall back to the service's direct stream address. */
  smapi?: { sid: number; id: string };
}

/** Radio services offered under MUSIC → Radio (Sonos music-service ids). */
// Off by default for now: stations are refused by the speakers (UPnP 402) – to be revisited.
const RADIO_SERVICES = (process.env.RADIO_SERVICES ?? '')
  .split(',')
  .map((x) => Number(x.trim()))
  .filter(Boolean);

export interface BrowseItem {
  id: string;
  title: string;
  subtitle?: string;
  art?: string;
  kind: 'folder' | 'artist' | 'album' | 'playlist' | 'genre' | 'track' | 'favorite' | 'station';
  browsable: boolean;
  play?: PlayRef;
}

export interface BrowseResult {
  id: string;
  title: string;
  items: BrowseItem[];
  total: number;
  start: number;
}

export interface QueueItem {
  position: number; // 1-based
  title: string;
  artist?: string;
  album?: string;
  art?: string;
  duration?: number;
}

export type PlayAction = 'now' | 'next' | 'replace' | 'end';

// ---------------------------------------------------------------- internal types

interface Player {
  uuid: string;
  name: string;
  host: string;
}

interface TopoGroup {
  id: string; // coordinator uuid
  coordinator: string;
  members: string[]; // visible player uuids, coordinator first
}

const topoParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  processEntities: { enabled: true, maxExpandedLength: 50_000_000, maxTotalExpansions: 10_000_000 },
  isArray: (name) => name === 'ZoneGroup' || name === 'ZoneGroupMember' || name === 'Satellite',
});

const STREAM_PREFIXES = [
  'x-sonosapi-stream:',
  'x-sonosapi-radio:',
  'x-rincon-mp3radio:',
  'x-sonosapi-hls:',
  'aac:',
  'hls-radio:',
  'x-rincon-stream:',
  'x-sonos-htastream:',
];

const SERVICE_IDS: Record<string, string> = {
  '2': 'Deezer',
  '9': 'Spotify',
  '12': 'Spotify',
  '160': 'SoundCloud',
  '174': 'TIDAL',
  '201': 'Amazon Music',
  '204': 'Apple Music',
  '254': 'TuneIn',
  '284': 'YouTube Music',
  '303': 'Sonos Radio',
  '333': 'TuneIn',
};

function serviceFromUri(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  if (uri.startsWith('x-file-cifs:') || uri.startsWith('x-smb:')) return 'Music Library';
  if (uri.startsWith('x-sonos-spotify:')) return 'Spotify';
  if (uri.startsWith('x-rincon-mp3radio:')) return 'Internet Radio';
  const sid = /[?&]sid=(\d+)/.exec(uri)?.[1];
  return sid ? SERVICE_IDS[sid] : undefined;
}

function isStream(uri: string | undefined, upnpClass: string | undefined): boolean {
  if (upnpClass?.includes('audioBroadcast')) return true;
  return !!uri && STREAM_PREFIXES.some((p) => uri.startsWith(p));
}

/** Radio metadata often has a raw stream URL where the title should be. */
function looksLikeUri(s: string | undefined): boolean {
  if (!s) return false;
  return (/^[a-z][a-z0-9+.-]*:\S+$/i.test(s)) || /\.(mp3|aac|m3u8?|pls)(\?|$)/i.test(s);
}

function yearOf(date: string | undefined): string | undefined {
  return date ? /^(\d{4})/.exec(date)?.[1] : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the system

export class SonosSystem extends EventEmitter {
  private players = new Map<string, Player>();
  private topology: TopoGroup[] = [];
  private groups = new Map<string, GroupState>();
  private groupStamp = new Map<string, number>(); // when `position` was measured
  private refreshTimers = new Map<string, NodeJS.Timeout>();
  private refreshing = new Set<string>();
  private nextCache = new Map<string, { key: string; next: TrackInfo | null }>();
  /** The next track as announced by each speaker's own change notifications (correct even when shuffled). */
  private nextFromEvent = new Map<string, TrackInfo | null>();
  private lastGroupVolumeSnapshot = new Map<string, number>();
  private subscribed = new Set<string>();
  private topologyWatcher?: string;
  private favoritesCache?: { at: number; items: BrowseItem[] };
  private spotifyAcct?: { at: number; acct: SonosSpotifyAccount };
  private pollTimer?: NodeJS.Timeout;
  private topoTimer?: NodeJS.Timeout;

  ready = false;
  /** Sonos music services (Sonos Radio, Triple M, …) via the Sonos Music API. */
  readonly services = new MusicServices(() => this.anyHost());
  status = 'Starting…';

  // ------------------------------------------------ lifecycle

  async start(): Promise<void> {
    const seeds = (process.env.SONOS_HOSTS ?? process.env.SONOS_HOST ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (;;) {
      try {
        let host: string | undefined = seeds[0];
        if (!host) {
          this.status = 'Searching for Sonos speakers…';
          const found = await new SonosDeviceDiscovery().SearchOne(10);
          host = found.host;
        }
        await this.refreshTopology(host);
        if (this.players.size === 0) throw new Error('No visible players in household');
        break;
      } catch (err) {
        this.status = `No Sonos speakers found yet (${(err as Error).message}). Retrying…`;
        console.warn('[sonos]', this.status);
        this.emitState();
        await sleep(10_000);
      }
    }

    this.ready = true;
    this.status = 'Connected';
    console.log(`[sonos] connected: ${[...this.players.values()].map((p) => p.name).join(', ')}`);
    await this.refreshAll();

    const pollMs = Number(process.env.POLL_INTERVAL_MS ?? 4000);
    this.pollTimer = setInterval(() => void this.refreshAll(), pollMs);
    this.topoTimer = setInterval(() => void this.refreshTopology().catch(() => undefined), 15_000);
  }

  stop(): void {
    clearInterval(this.pollTimer);
    clearInterval(this.topoTimer);
  }

  // ------------------------------------------------ topology

  private anyHost(): string {
    const p = this.players.values().next().value as Player | undefined;
    if (!p) throw new Error('No Sonos speakers available');
    return p.host;
  }

  async refreshTopology(seedHost?: string): Promise<void> {
    const hosts = seedHost ? [seedHost] : [...this.players.values()].map((p) => p.host);
    let xml: string | undefined;
    for (const host of hosts) {
      try {
        const res = await soap(host, 'ZoneGroupTopology', 'GetZoneGroupState');
        xml = res.ZoneGroupState;
        break;
      } catch {
        // try next speaker
      }
    }
    if (!xml) throw new Error('Could not read zone group state');

    const doc = topoParser.parse(xml);
    const zoneGroups: Record<string, unknown>[] =
      doc?.ZoneGroupState?.ZoneGroups?.ZoneGroup ?? doc?.ZoneGroups?.ZoneGroup ?? [];

    const players = new Map<string, Player>();
    const topology: TopoGroup[] = [];

    for (const zg of zoneGroups) {
      const coordinator = String(zg.Coordinator ?? '');
      const members: string[] = [];
      for (const m of (zg.ZoneGroupMember as Record<string, string>[]) ?? []) {
        if (m.Invisible === '1' || m.IsZoneBridge === '1') continue;
        const host = /^https?:\/\/([^:/]+)/.exec(m.Location ?? '')?.[1];
        if (!host || !m.UUID) continue;
        players.set(m.UUID, { uuid: m.UUID, name: m.ZoneName ?? m.UUID, host });
        members.push(m.UUID);
      }
      if (!members.includes(coordinator)) continue; // e.g. a Boost/Bridge "group"
      members.sort((a, b) => (a === coordinator ? -1 : b === coordinator ? 1 : 0));
      topology.push({ id: coordinator, coordinator, members });
    }

    const changed = JSON.stringify(topology) !== JSON.stringify(this.topology);
    this.players = players;
    this.topology = topology;

    for (const id of [...this.groups.keys()]) {
      if (!topology.some((g) => g.id === id)) this.groups.delete(id);
    }
    this.subscribeEvents();
    if (changed && this.ready) {
      await Promise.all(topology.map((g) => this.refreshGroup(g.id)));
      this.emitState();
    }
  }

  // ------------------------------------------------ events

  private subscribeEvents(): void {
    if (process.env.SONOS_DISABLE_EVENTS === '1') return;
    for (const p of this.players.values()) {
      if (this.subscribed.has(p.uuid)) continue;
      this.subscribed.add(p.uuid);
      try {
        const dev = new SonosDevice(p.host, 1400, p.uuid);
        const onError = (err: unknown) => console.warn(`[events] ${p.name}: ${(err as Error)?.message ?? err}`);
        const touch = () => this.scheduleRefresh(this.groupIdFor(p.uuid));
        dev.AVTransportService.Events.on('serviceEvent', (e) => {
          if (e && 'NextTrackMetaData' in e) {
            const t = e.NextTrackMetaData as { Title?: string; Artist?: string; Album?: string; AlbumArtUri?: string } | string | undefined;
            this.nextFromEvent.set(
              p.uuid,
              t && typeof t === 'object' && t.Title
                ? { title: t.Title, artist: t.Artist, album: t.Album, art: this.artUrl(t.AlbumArtUri, p.host) }
                : null,
            );
          }
          touch();
        });
        dev.AVTransportService.Events.on('subscriptionError', onError);
        dev.RenderingControlService.Events.on('serviceEvent', touch);
        dev.GroupRenderingControlService.Events.on('serviceEvent', touch);
        dev.QueueService.Events.on('serviceEvent', touch);
        if (!this.topologyWatcher) {
          this.topologyWatcher = p.uuid;
          dev.ZoneGroupTopologyService.Events.on('serviceEvent', () => {
            void this.refreshTopology().catch(() => undefined);
          });
        }
      } catch (err) {
        console.warn(`[events] could not subscribe to ${p.name}:`, (err as Error).message);
      }
    }
  }

  private groupIdFor(uuid: string): string | undefined {
    return this.topology.find((g) => g.members.includes(uuid))?.id;
  }

  private scheduleRefresh(groupId: string | undefined, delay = 120): void {
    if (!groupId) return;
    clearTimeout(this.refreshTimers.get(groupId));
    this.refreshTimers.set(
      groupId,
      setTimeout(() => {
        this.refreshTimers.delete(groupId);
        void this.refreshGroup(groupId).then(() => this.emitState());
      }, delay),
    );
  }

  // ------------------------------------------------ state

  private async refreshAll(): Promise<void> {
    if (!this.ready) return;
    await Promise.all(this.topology.map((g) => this.refreshGroup(g.id)));
    this.emitState();
  }

  private artUrl(raw: string | undefined, host: string): string | undefined {
    if (!raw) return undefined;
    const abs = /^https?:\/\//i.test(raw) ? raw : `http://${host}:1400${raw.startsWith('/') ? '' : '/'}${raw}`;
    return abs.startsWith('https://') ? abs : `/api/art?u=${encodeURIComponent(abs)}`;
  }

  /** Is this URL one we may proxy? (Only our speakers, or public hosts.) */
  isProxyableArt(u: URL): boolean {
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname;
    if ([...this.players.values()].some((p) => p.host === h)) return true;
    const privateHost =
      h === 'localhost' ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.includes(':') || // IPv6 literal
      !h.includes('.');
    return !privateHost;
  }

  private trackFromDidl(obj: DidlObject | undefined, host: string, uri?: string): TrackInfo | null {
    if (!obj) return null;
    return {
      title: obj.title,
      artist: obj.creator,
      album: obj.album,
      albumArtist: obj.albumArtist,
      art: this.artUrl(obj.artUri, host),
      year: yearOf(obj.date),
      genre: obj.genre,
      trackNumber: obj.trackNumber,
      duration: obj.duration,
      service: serviceFromUri(uri ?? obj.uri),
    };
  }

  async refreshGroup(groupId: string): Promise<void> {
    const topo = this.topology.find((g) => g.id === groupId);
    const coord = topo && this.players.get(topo.coordinator);
    if (!topo || !coord) return;
    if (this.refreshing.has(groupId)) {
      this.scheduleRefresh(groupId, 300);
      return;
    }
    this.refreshing.add(groupId);
    const h = coord.host;
    try {
      const [ti, pi, mi, ts, actions, gv, gm, memberStates] = await Promise.all([
        soap(h, 'AVTransport', 'GetTransportInfo', { InstanceID: 0 }),
        soap(h, 'AVTransport', 'GetPositionInfo', { InstanceID: 0 }),
        soap(h, 'AVTransport', 'GetMediaInfo', { InstanceID: 0 }),
        soap(h, 'AVTransport', 'GetTransportSettings', { InstanceID: 0 }),
        soap(h, 'AVTransport', 'GetCurrentTransportActions', { InstanceID: 0 }).catch(() => ({ Actions: '' })),
        soap(h, 'GroupRenderingControl', 'GetGroupVolume', { InstanceID: 0 }).catch(() => null),
        soap(h, 'GroupRenderingControl', 'GetGroupMute', { InstanceID: 0 }).catch(() => null),
        Promise.all(
          topo.members.map(async (uuid): Promise<RoomState> => {
            const p = this.players.get(uuid)!;
            const [v, m] = await Promise.all([
              soap(p.host, 'RenderingControl', 'GetVolume', { InstanceID: 0, Channel: 'Master' }).catch(() => null),
              soap(p.host, 'RenderingControl', 'GetMute', { InstanceID: 0, Channel: 'Master' }).catch(() => null),
            ]);
            return { id: uuid, name: p.name, volume: Number(v?.CurrentVolume ?? 0), muted: m?.CurrentMute === '1' };
          }),
        ),
      ]);

      const currentUri = mi.CurrentURI ?? '';
      let source: Source = 'stream';
      if (!currentUri) source = 'none';
      else if (currentUri.startsWith('x-rincon-queue:')) source = 'queue';
      else if (currentUri.startsWith('x-sonos-htastream:')) source = 'tv';
      else if (currentUri.startsWith('x-rincon-stream:')) source = 'linein';
      else if (currentUri.startsWith('x-sonos-vli:') || currentUri.startsWith('x-sonosapi-vli:')) source = 'connect';

      const trackObj = parseDidlSingle(pi.TrackMetaData);
      const mediaObj = parseDidlSingle(mi.CurrentURIMetaData);
      let track = this.trackFromDidl(trackObj, h, pi.TrackURI);

      if (source === 'stream' || source === 'connect') {
        const station = mediaObj?.title && !looksLikeUri(mediaObj.title) ? mediaObj.title : undefined;
        if (!track) track = { title: station ?? 'Radio' };
        track.station = station;
        if (trackObj?.streamContent && (!track.artist || looksLikeUri(track.title) || track.title === station)) {
          const sc = trackObj.streamContent;
          const idx = sc.indexOf(' - ');
          if (idx > 0) {
            track.artist = sc.slice(0, idx).trim();
            track.title = sc.slice(idx + 3).trim();
          } else {
            track.title = sc;
          }
        }
        if (looksLikeUri(track.title)) track.title = station ?? 'Radio';
        if (!track.art) track.art = this.artUrl(mediaObj?.artUri, h);
        track.service ??= serviceFromUri(currentUri);
      } else if (source === 'tv') {
        track = { title: 'TV', artist: coord.name };
      } else if (source === 'linein') {
        track = { title: 'Line-In', artist: mediaObj?.title };
      } else if (source === 'none') {
        track = null;
      }

      const playMode = ts.PlayMode ?? 'NORMAL';
      const shuffle = playMode.startsWith('SHUFFLE');
      const repeat: Repeat =
        playMode === 'REPEAT_ALL' || playMode === 'SHUFFLE'
          ? 'all'
          : playMode === 'REPEAT_ONE' || playMode === 'SHUFFLE_REPEAT_ONE'
            ? 'one'
            : 'none';

      const trackNumber = Number(pi.Track ?? 0);
      const queueLength = Number(mi.NrTracks ?? 0);
      let queueVersion = '';
      let next: TrackInfo | null = null;

      // Peek at the queue: gives us the queue's UpdateID (so clients know when to refetch)
      // and the upcoming track (when playing in order).
      if (source === 'queue' || queueLength > 0) {
        try {
          const peekIndex = source === 'queue' && trackNumber > 0 && trackNumber < queueLength ? trackNumber : 0;
          const key = `${peekIndex}`;
          const res = await soap(h, 'ContentDirectory', 'Browse', {
            ObjectID: 'Q:0',
            BrowseFlag: 'BrowseDirectChildren',
            Filter: '*',
            StartingIndex: peekIndex,
            RequestedCount: 1,
            SortCriteria: '',
          });
          queueVersion = res.UpdateID ?? '';
          const cached = this.nextCache.get(groupId);
          if (cached && cached.key === `${queueVersion}:${key}`) next = cached.next;
          else {
            const obj = parseDidl(res.Result)[0];
            next = this.trackFromDidl(obj, h);
            this.nextCache.set(groupId, { key: `${queueVersion}:${key}`, next });
          }
          if (source !== 'queue' || repeat === 'one') {
            next = null;
          } else if (shuffle) {
            // Shuffled: trust what the speaker announced as next; otherwise fall back to the queue
            // (Sonos reorders the queue when shuffling, so the peek is usually right too).
            if (this.nextFromEvent.has(topo.coordinator)) next = this.nextFromEvent.get(topo.coordinator) ?? null;
          } else if (!(peekIndex > 0 || (repeat === 'all' && queueLength > 0))) {
            next = null;
          }
        } catch {
          // queue not available (e.g. a TV-only soundbar with an empty queue)
        }
      }

      const act = (actions.Actions ?? '').split(',').map((s) => s.trim());
      const transport = ti.CurrentTransportState ?? 'STOPPED';
      const state: GroupState['state'] =
        transport === 'PLAYING' ? 'PLAYING' : transport === 'PAUSED_PLAYBACK' ? 'PAUSED' : transport === 'TRANSITIONING' ? 'TRANSITIONING' : 'STOPPED';

      const names = topo.members.map((id) => this.players.get(id)?.name ?? id);
      const group: GroupState = {
        id: groupId,
        name: names.length > 1 ? `${names[0]} + ${names.length - 1}` : names[0],
        coordinatorId: topo.coordinator,
        members: memberStates,
        volume: gv ? Number(gv.CurrentVolume) : memberStates[0]?.volume ?? 0,
        muted: gm ? gm.CurrentMute === '1' : !!memberStates[0]?.muted,
        state,
        source,
        track,
        next,
        position: parseTime(pi.RelTime),
        duration: parseTime(pi.TrackDuration) || track?.duration || 0,
        trackNumber,
        queueLength,
        queueVersion,
        shuffle,
        repeat,
        canSkip: act.includes('Next') || act.includes('Previous') || source === 'queue',
        canSeek: act.includes('Seek') || act.includes('X_DLNA_SeekTime') || source === 'queue',
        canPause: source !== 'tv' && source !== 'linein' && (act.length <= 1 || act.includes('Pause')),
      };
      this.groups.set(groupId, group);
      this.groupStamp.set(groupId, Date.now());
    } catch (err) {
      console.warn(`[sonos] refresh of ${coord.name} failed:`, (err as Error).message);
    } finally {
      this.refreshing.delete(groupId);
    }
  }

  /** Groups in the user's preferred order, with live-extrapolated playback position. */
  snapshot(): { ready: boolean; status: string; groups: GroupState[]; rooms: { id: string; name: string }[] } {
    const order = getSettings().roomOrder;
    const rank = (uuid: string) => {
      const i = order.indexOf(uuid);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    const now = Date.now();
    const groups = this.topology
      .map((t) => this.groups.get(t.id))
      .filter((g): g is GroupState => !!g)
      .map((g) => {
        const stamp = this.groupStamp.get(g.id) ?? now;
        const position = g.state === 'PLAYING' ? Math.min(g.duration || Infinity, g.position + (now - stamp) / 1000) : g.position;
        return { ...g, position };
      })
      .sort((a, b) => {
        const ra = Math.min(...a.members.map((m) => rank(m.id)));
        const rb = Math.min(...b.members.map((m) => rank(m.id)));
        return ra - rb || a.name.localeCompare(b.name);
      });
    const rooms = [...this.players.values()]
      .map((p) => ({ id: p.uuid, name: p.name }))
      .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
    return { ready: this.ready, status: this.status, groups, rooms };
  }

  private emitState(): void {
    this.emit('state', this.snapshot());
  }

  // ------------------------------------------------ helpers for commands

  private coordinatorOf(groupId: string): Player {
    const topo = this.topology.find((g) => g.id === groupId || g.members.includes(groupId));
    const p = topo && this.players.get(topo.coordinator);
    if (!p) throw new UserError('That room or group is no longer available');
    return p;
  }

  private player(uuid: string): Player {
    const p = this.players.get(uuid);
    if (!p) throw new UserError('Unknown room');
    return p;
  }

  private async after(groupId: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } finally {
      this.scheduleRefresh(this.topology.find((g) => g.id === groupId || g.members.includes(groupId))?.id, 80);
    }
  }

  // ------------------------------------------------ transport

  async transport(groupId: string, action: 'play' | 'pause' | 'toggle' | 'next' | 'previous'): Promise<void> {
    const c = this.coordinatorOf(groupId);
    const g = this.groups.get(c.uuid);
    await this.after(groupId, async () => {
      let a = action;
      if (a === 'toggle') a = g?.state === 'PLAYING' || g?.state === 'TRANSITIONING' ? 'pause' : 'play';
      switch (a) {
        case 'play':
          await soap(c.host, 'AVTransport', 'Play', { InstanceID: 0, Speed: 1 });
          break;
        case 'pause':
          try {
            await soap(c.host, 'AVTransport', 'Pause', { InstanceID: 0 });
          } catch {
            await soap(c.host, 'AVTransport', 'Stop', { InstanceID: 0 }); // some radio streams can't pause
          }
          break;
        case 'next':
          await soap(c.host, 'AVTransport', 'Next', { InstanceID: 0 });
          break;
        case 'previous':
          await soap(c.host, 'AVTransport', 'Previous', { InstanceID: 0 });
          break;
      }
    });
  }

  async seek(groupId: string, seconds: number): Promise<void> {
    const c = this.coordinatorOf(groupId);
    await this.after(groupId, () =>
      soap(c.host, 'AVTransport', 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: formatTime(seconds) }),
    );
  }

  async setPlayMode(groupId: string, opts: { shuffle?: boolean; repeat?: Repeat }): Promise<void> {
    const c = this.coordinatorOf(groupId);
    const g = this.groups.get(c.uuid);
    const shuffle = opts.shuffle ?? g?.shuffle ?? false;
    const repeat = opts.repeat ?? g?.repeat ?? 'none';
    const mode = shuffle
      ? { none: 'SHUFFLE_NOREPEAT', all: 'SHUFFLE', one: 'SHUFFLE_REPEAT_ONE' }[repeat]
      : { none: 'NORMAL', all: 'REPEAT_ALL', one: 'REPEAT_ONE' }[repeat];
    await this.after(groupId, () => soap(c.host, 'AVTransport', 'SetPlayMode', { InstanceID: 0, NewPlayMode: mode }));
  }

  // ------------------------------------------------ volume

  async setRoomVolume(uuid: string, opts: { volume?: number; muted?: boolean }): Promise<void> {
    const p = this.player(uuid);
    await this.after(uuid, async () => {
      if (opts.volume != null) {
        const v = Math.max(0, Math.min(100, Math.round(opts.volume)));
        await soap(p.host, 'RenderingControl', 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: v });
      }
      if (opts.muted != null) {
        await soap(p.host, 'RenderingControl', 'SetMute', { InstanceID: 0, Channel: 'Master', DesiredMute: opts.muted });
      }
    });
  }

  async setGroupVolume(groupId: string, opts: { volume?: number; muted?: boolean }): Promise<void> {
    const c = this.coordinatorOf(groupId);
    await this.after(groupId, async () => {
      if (opts.volume != null) {
        // Sonos scales each room relative to a snapshot of their volumes; take a fresh snapshot
        // at the start of each adjustment "gesture" so individual-room changes are respected.
        const last = this.lastGroupVolumeSnapshot.get(c.uuid) ?? 0;
        if (Date.now() - last > 2500) {
          await soap(c.host, 'GroupRenderingControl', 'SnapshotGroupVolume', { InstanceID: 0 });
        }
        this.lastGroupVolumeSnapshot.set(c.uuid, Date.now());
        const v = Math.max(0, Math.min(100, Math.round(opts.volume)));
        await soap(c.host, 'GroupRenderingControl', 'SetGroupVolume', { InstanceID: 0, DesiredVolume: v });
      }
      if (opts.muted != null) {
        await soap(c.host, 'GroupRenderingControl', 'SetGroupMute', { InstanceID: 0, DesiredMute: opts.muted });
      }
    });
  }

  // ------------------------------------------------ grouping

  /** Make the group contain exactly `memberIds` (in addition to nothing else). */
  async setGroupMembers(groupId: string, memberIds: string[]): Promise<void> {
    const topo = this.topology.find((g) => g.id === groupId);
    if (!topo) throw new UserError('That group is no longer available');
    const wanted = memberIds.filter((id) => this.players.has(id));
    if (wanted.length === 0) throw new UserError('A group needs at least one room');

    let coordinator = topo.coordinator;
    try {
      // If the current coordinator is being removed, hand the music over to another wanted room first.
      if (!wanted.includes(coordinator)) {
        const heir = wanted.find((id) => topo.members.includes(id));
        const old = this.player(coordinator);
        if (heir) {
          await soap(old.host, 'AVTransport', 'DelegateGroupCoordinationTo', {
            InstanceID: 0,
            NewCoordinator: heir,
            RejoinGroup: false,
          });
          coordinator = heir;
          await sleep(500);
        } else {
          await soap(old.host, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup', { InstanceID: 0 });
          coordinator = wanted[0];
        }
      }
      // Remove rooms that are no longer wanted.
      for (const id of topo.members) {
        if (!wanted.includes(id) && id !== topo.coordinator) {
          await soap(this.player(id).host, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup', { InstanceID: 0 });
        }
      }
      // Add rooms that should join.
      for (const id of wanted) {
        if (id === coordinator) continue;
        const inGroupAlready = topo.members.includes(id) && coordinator === topo.coordinator;
        if (inGroupAlready) continue;
        await soap(this.player(id).host, 'AVTransport', 'SetAVTransportURI', {
          InstanceID: 0,
          CurrentURI: `x-rincon:${coordinator}`,
          CurrentURIMetaData: '',
        });
      }
    } finally {
      await sleep(400);
      await this.refreshTopology().catch(() => undefined);
      await this.refreshAll();
    }
  }

  async setGroupOrder(groupIds: string[]): Promise<void> {
    const ordered: string[] = [];
    for (const gid of groupIds) {
      const topo = this.topology.find((g) => g.id === gid);
      if (topo) ordered.push(...topo.members);
    }
    const rest = getSettings().roomOrder.filter((id) => !ordered.includes(id));
    saveSettings({ roomOrder: [...ordered, ...rest] });
    this.emitState();
  }

  // ------------------------------------------------ queue

  async getQueue(groupId: string): Promise<{ items: QueueItem[]; total: number; version: string }> {
    const c = this.coordinatorOf(groupId);
    const items: QueueItem[] = [];
    let total = 0;
    let version = '';
    const max = Number(process.env.QUEUE_MAX ?? 2000);
    do {
      const res = await soap(c.host, 'ContentDirectory', 'Browse', {
        ObjectID: 'Q:0',
        BrowseFlag: 'BrowseDirectChildren',
        Filter: '*',
        StartingIndex: items.length,
        RequestedCount: 100,
        SortCriteria: '',
      });
      total = Number(res.TotalMatches ?? 0);
      version = res.UpdateID ?? '';
      const page = parseDidl(res.Result);
      if (page.length === 0) break;
      for (const obj of page) {
        items.push({
          position: items.length + 1,
          title: obj.title,
          artist: obj.creator,
          album: obj.album,
          art: this.artUrl(obj.artUri, c.host),
          duration: obj.duration,
        });
      }
    } while (items.length < total && items.length < max);
    return { items, total, version };
  }

  private async ensureQueueSource(c: Player): Promise<void> {
    const g = this.groups.get(c.uuid);
    if (g?.source === 'queue') return;
    await soap(c.host, 'AVTransport', 'SetAVTransportURI', {
      InstanceID: 0,
      CurrentURI: `x-rincon-queue:${c.uuid}#0`,
      CurrentURIMetaData: '',
    });
  }

  private async seekTrackAndPlay(c: Player, trackNr: number): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await soap(c.host, 'AVTransport', 'Seek', { InstanceID: 0, Unit: 'TRACK_NR', Target: String(trackNr) });
        break;
      } catch (err) {
        if (attempt >= 2) throw err;
        await sleep(300);
      }
    }
    await soap(c.host, 'AVTransport', 'Play', { InstanceID: 0, Speed: 1 });
  }

  async playQueuePosition(groupId: string, position: number): Promise<void> {
    const c = this.coordinatorOf(groupId);
    await this.after(groupId, async () => {
      await this.ensureQueueSource(c);
      await this.seekTrackAndPlay(c, position);
    });
  }

  async moveQueueItem(groupId: string, from: number, to: number): Promise<void> {
    if (from === to) return;
    const c = this.coordinatorOf(groupId);
    // InsertBefore refers to positions in the queue *before* the move.
    const insertBefore = to > from ? to + 1 : to;
    await this.after(groupId, () =>
      soap(c.host, 'AVTransport', 'ReorderTracksInQueue', {
        InstanceID: 0,
        StartingIndex: from,
        NumberOfTracks: 1,
        InsertBefore: insertBefore,
        UpdateID: 0,
      }),
    );
  }

  async removeQueueItems(groupId: string, positions: number[]): Promise<void> {
    const c = this.coordinatorOf(groupId);
    const sorted = [...new Set(positions)].sort((a, b) => b - a); // remove from the end so indices stay valid
    await this.after(groupId, async () => {
      for (const pos of sorted) {
        await soap(c.host, 'AVTransport', 'RemoveTrackRangeFromQueue', {
          InstanceID: 0,
          UpdateID: 0,
          StartingIndex: pos,
          NumberOfTracks: 1,
        });
      }
    });
  }

  async clearQueue(groupId: string): Promise<void> {
    const c = this.coordinatorOf(groupId);
    await this.after(groupId, () => soap(c.host, 'AVTransport', 'RemoveAllTracksFromQueue', { InstanceID: 0 }));
  }

  // ------------------------------------------------ playing content

  async playItem(groupId: string, item: PlayRef, action: PlayAction): Promise<void> {
    const c = this.coordinatorOf(groupId);
    const g = this.groups.get(c.uuid);

    const playDirect = async () => {
      await soap(c.host, 'AVTransport', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: item.uri, CurrentURIMetaData: item.meta });
      await soap(c.host, 'AVTransport', 'Play', { InstanceID: 0, Speed: 1 });
    };

    const enqueue = async (position: number, asNext: boolean) => {
      const res = await soap(c.host, 'AVTransport', 'AddURIToQueue', {
        InstanceID: 0,
        EnqueuedURI: item.uri,
        EnqueuedURIMetaData: item.meta,
        DesiredFirstTrackNumberEnqueued: position,
        EnqueueAsNext: asNext,
      });
      return Number(res.FirstTrackNumberEnqueued ?? 1) || 1;
    };

    await this.after(groupId, async () => {
      if (item.stream) {
        if (action === 'next' || action === 'end') throw new UserError('Radio stations play directly and can’t be queued');
        try {
          await playDirect();
        } catch (err) {
          if (!item.smapi || !(err instanceof SonosSoapError)) throw err;
          // Sonos refused the service URI: ask the service for the station's direct stream instead.
          console.warn(`[radio] ${item.title}: service URI refused (${err.message}); trying the direct stream`);
          try {
            const direct = await this.services.mediaUri(item.smapi.sid, item.smapi.id);
            await soap(c.host, 'AVTransport', 'SetAVTransportURI', { InstanceID: 0, CurrentURI: direct, CurrentURIMetaData: item.meta });
            await soap(c.host, 'AVTransport', 'Play', { InstanceID: 0, Speed: 1 });
          } catch (err2) {
            console.warn(`[radio] ${item.title}: direct stream failed too: ${(err2 as Error).message}`);
            throw new UserError(`Sonos couldn’t play “${item.title}”. The station may be offline, or the service may need adding in the Sonos app first.`);
          }
        }
        return;
      }
      const onQueue = g?.source === 'queue' && (g?.trackNumber ?? 0) > 0;
      try {
        switch (action) {
          case 'end':
            await enqueue(0, false);
            break;
          case 'next':
            await enqueue(onQueue ? g!.trackNumber + 1 : 0, onQueue);
            break;
          case 'now': {
            const first = await enqueue(onQueue ? g!.trackNumber + 1 : 0, onQueue);
            await this.ensureQueueSource(c);
            await this.seekTrackAndPlay(c, first);
            break;
          }
          case 'replace': {
            await soap(c.host, 'AVTransport', 'RemoveAllTracksFromQueue', { InstanceID: 0 });
            await enqueue(0, false);
            await this.ensureQueueSource(c);
            await this.seekTrackAndPlay(c, 1);
            break;
          }
        }
      } catch (err) {
        const isSpotify = /spotify/i.test(item.uri);
        const spotifyHint = () =>
          new UserError(
            'Sonos couldn’t play this Spotify item. Check that Spotify is added in the Sonos app; if it is, see “Spotify troubleshooting” in the README.',
          );
        // Some favorites are really streams in disguise – fall back to playing them directly.
        if (err instanceof SonosSoapError && (action === 'now' || action === 'replace')) {
          try {
            await playDirect();
          } catch (err2) {
            if (isSpotify) throw spotifyHint();
            throw err2;
          }
          return;
        }
        if (err instanceof SonosSoapError && isSpotify) throw spotifyHint();
        throw err;
      }
    });
  }

  // ------------------------------------------------ browse & search

  private async browseRaw(objectId: string, start: number, count: number): Promise<{ objs: DidlObject[]; total: number }> {
    const res = await soap(this.anyHost(), 'ContentDirectory', 'Browse', {
      ObjectID: objectId,
      BrowseFlag: 'BrowseDirectChildren',
      Filter: '*',
      StartingIndex: start,
      RequestedCount: count,
      SortCriteria: '',
    }, 15000);
    return { objs: parseDidl(res.Result), total: Number(res.TotalMatches ?? 0) };
  }

  private toBrowseItem(obj: DidlObject): BrowseItem {
    const host = this.anyHost();
    const art = this.artUrl(obj.artUri, host);

    // Sonos Favorites: the real item lives in r:resMD.
    if (obj.parentId === 'FV:2' || obj.upnpClass.includes('sonos-favorite')) {
      const inner = parseDidlSingle(obj.resMD);
      const stream = isStream(obj.uri, inner?.upnpClass);
      return {
        id: obj.id,
        title: obj.title,
        subtitle: obj.description ?? inner?.creator,
        art,
        kind: stream ? 'station' : 'favorite',
        browsable: false,
        play: obj.uri ? { uri: obj.uri, meta: obj.resMD ?? '', stream, title: obj.title } : undefined,
      };
    }

    const cls = obj.upnpClass;
    let kind: BrowseItem['kind'] = obj.isContainer ? 'folder' : 'track';
    if (cls.includes('musicArtist') || cls.includes('person')) kind = 'artist';
    else if (cls.includes('musicAlbum')) kind = 'album';
    else if (cls.includes('playlistContainer')) kind = 'playlist';
    else if (cls.includes('genre')) kind = 'genre';
    else if (cls.includes('audioBroadcast')) kind = 'station';

    let uri = obj.uri;
    // Library containers occasionally come back without a <res>; build the standard container URI.
    if (!uri && obj.isContainer && /^(A|S):.+\//.test(obj.id)) {
      uri = `x-rincon-playlist:${this.coordinatorOfAny()}#${obj.id}`;
    }

    const stream = isStream(uri, cls);
    const subtitle = kind === 'album' || kind === 'track' ? [obj.creator, kind === 'track' ? obj.album : undefined].filter(Boolean).join(' · ') : undefined;

    return {
      id: obj.id,
      title: obj.title,
      subtitle: subtitle || undefined,
      art,
      kind,
      browsable: obj.isContainer,
      play: uri ? { uri, meta: buildMetadata(obj), stream, title: obj.title } : undefined,
    };
  }

  /** Map a Sonos music-service menu entry to a browse item (with a play reference for stations). */
  private smapiItem(sid: number, e: Record<string, unknown>): BrowseItem {
    const str = (v: unknown) => (v == null || typeof v === 'object' ? undefined : String(v));
    const sub = (o: unknown, k: string) => (o && typeof o === 'object' ? str((o as Record<string, unknown>)[k]) : undefined);
    const itemId = String(e.id ?? '');
    const type = String(e.itemType ?? '');
    const title = str(e.title) ?? itemId;
    const art = str(e.albumArtURI) ?? sub(e.streamMetadata, 'logo') ?? sub(e.trackMetadata, 'albumArtURI');
    const subtitle = str(e.summary) ?? sub(e.streamMetadata, 'currentShow') ?? sub(e.trackMetadata, 'artist');
    const isCollection = e._collection === true;
    const browsable = isCollection && str(e.canEnumerate) !== 'false';
    const acctType = sid * 256 + 7;
    const enc = encodeURIComponent(itemId);

    let play: PlayRef | undefined;
    if (type === 'stream' && (!isCollection || str(e.canPlay) === 'true')) {
      play = {
        uri: `x-sonosapi-stream:${enc}?sid=${sid}&flags=8224&sn=0`,
        meta: buildMetadata({ id: `F00092020${enc}`, parentId: 'L', title, upnpClass: 'object.item.audioItem.audioBroadcast', desc: `SA_RINCON${acctType}_` }, 'item'),
        stream: true,
        title,
        smapi: { sid, id: itemId },
      };
    } else if (type === 'program' && (!isCollection || str(e.canPlay) === 'true')) {
      play = {
        uri: `x-sonosapi-radio:${enc}?sid=${sid}&flags=8300&sn=0`,
        meta: buildMetadata({ id: `100c206c${enc}`, parentId: 'L', title, upnpClass: 'object.item.audioItem.audioBroadcast', desc: `SA_RINCON${acctType}_` }, 'item'),
        stream: true,
        title,
        smapi: { sid, id: itemId },
      };
    }

    const kind: BrowseItem['kind'] = play ? 'station' : browsable ? 'folder' : 'track';
    return {
      id: browsable ? `smapi:${sid}:${itemId}` : `smapi-item:${sid}:${itemId}`,
      title,
      subtitle: subtitle ?? (!play && !browsable ? 'Not supported yet' : undefined),
      art: this.artUrl(art, this.anyHost()),
      kind,
      browsable,
      play,
    };
  }

  private coordinatorOfAny(): string {
    return this.topology[0]?.coordinator ?? [...this.players.keys()][0];
  }

  async browse(id: string, start = 0, count = 100): Promise<BrowseResult> {
    const folder = (fid: string, title: string, subtitle?: string): BrowseItem => ({ id: fid, title, subtitle, kind: 'folder', browsable: true });

    if (id === 'root' || !id) {
      const items = [
        folder('FV:2', 'Sonos Favorites', 'Your saved stations, playlists & albums'),
        folder(
          'sp:root',
          'Spotify',
          spotifyLinked() ? 'Your playlists, albums, artists & liked songs' : spotifyConfigured() ? 'Tap to connect your account' : 'Not set up yet',
        ),
        ...(RADIO_SERVICES.length ? [folder('radio', 'Radio', 'Live stations (experimental)')] : []),
        folder('SQ:', 'Sonos Playlists'),
        folder('lib', 'Music Library', 'Music from your shared folders'),
      ];
      return { id: 'root', title: 'Music', items, total: items.length, start: 0 };
    }
    if (id === 'radio') {
      const list = await this.services.list();
      const items = RADIO_SERVICES.map((sid) => list.find((s) => s.id === sid))
        .filter((s): s is NonNullable<typeof s> => !!s)
        .map((s) => folder(`smapi:${s.id}:root`, s.name));
      return { id, title: 'Radio', items, total: items.length, start: 0 };
    }
    const sm = /^smapi:(\d+):(.+)$/.exec(id);
    if (sm) {
      const sid = Number(sm[1]);
      const menu = await this.services.menu(sid, sm[2], start, Math.min(count, 100));
      const items = menu.entries.map((e) => this.smapiItem(sid, e));
      return { id, title: 'Radio', items, total: Math.max(menu.total, start + items.length), start };
    }
    if (id.startsWith('sp:')) {
      const acct = spotifyLinked() ? await this.spotifyAccount().catch(() => undefined) : undefined;
      return spotifyBrowse(id, start, count, acct);
    }
    if (id === 'lib') {
      const items = [
        folder('A:ALBUMARTIST', 'Artists'),
        folder('A:ALBUM', 'Albums'),
        folder('A:TRACKS', 'Songs'),
        folder('A:GENRE', 'Genres'),
        folder('A:COMPOSER', 'Composers'),
        folder('A:PLAYLISTS', 'Imported Playlists'),
        folder('S:', 'Folders'),
      ];
      return { id: 'lib', title: 'Music Library', items, total: items.length, start: 0 };
    }

    const { objs, total } = await this.browseRaw(id, start, Math.min(count, 200));
    const titles: Record<string, string> = {
      'FV:2': 'Sonos Favorites',
      'SQ:': 'Sonos Playlists',
      'A:ALBUMARTIST': 'Artists',
      'A:ALBUM': 'Albums',
      'A:TRACKS': 'Songs',
      'A:GENRE': 'Genres',
      'A:COMPOSER': 'Composers',
      'A:PLAYLISTS': 'Imported Playlists',
      'S:': 'Folders',
    };
    return {
      id,
      title: titles[id] ?? decodeURIComponent(id.split('/').pop() ?? id),
      items: objs.map((o) => this.toBrowseItem(o)),
      total,
      start,
    };
  }

  private async favorites(): Promise<BrowseItem[]> {
    if (this.favoritesCache && Date.now() - this.favoritesCache.at < 30_000) return this.favoritesCache.items;
    const { objs } = await this.browseRaw('FV:2', 0, 500);
    const items = objs.map((o) => this.toBrowseItem(o));
    this.favoritesCache = { at: Date.now(), items };
    return items;
  }

  async search(q: string): Promise<{ title: string; items: BrowseItem[] }[]> {
    const term = q.trim();
    if (!term) return [];
    const lower = term.toLowerCase();
    const lib = async (prefix: string) => {
      try {
        const { objs } = await this.browseRaw(`${prefix}:${term}`, 0, 30);
        return objs.map((o) => this.toBrowseItem(o));
      } catch {
        return [];
      }
    };
    const spotify = async () => {
      if (!spotifyLinked()) return [];
      const acct = await this.spotifyAccount().catch(() => undefined);
      try {
        return await spotifySearch(term, acct);
      } catch (err) {
        console.warn('[spotify] search failed:', (err as Error).message);
        return [{ title: 'Spotify', items: [{ id: 'sp:error', title: 'Spotify search failed', subtitle: (err as Error).message, kind: 'folder' as const, browsable: false }] }];
      }
    };
    const [favs, playlists, sp, artists, albums, tracks] = await Promise.all([
      this.favorites().catch(() => []),
      this.browseRaw('SQ:', 0, 500).then((r) => r.objs.map((o) => this.toBrowseItem(o))).catch(() => []),
      spotify(),
      lib('A:ALBUMARTIST'),
      lib('A:ALBUM'),
      lib('A:TRACKS'),
    ]);
    const match = (i: BrowseItem) => i.title.toLowerCase().includes(lower) || !!i.subtitle?.toLowerCase().includes(lower);
    const libPrefix = sp.length ? 'Library · ' : '';
    return [
      { title: 'Favorites', items: favs.filter(match) },
      { title: 'Sonos Playlists', items: playlists.filter(match) },
      ...sp,
      { title: `${libPrefix}Artists`, items: artists },
      { title: `${libPrefix}Albums`, items: albums },
      { title: `${libPrefix}Songs`, items: tracks },
    ].filter((s) => s.items.length > 0);
  }

  // ------------------------------------------------ Spotify account (as known to the speakers)

  /**
   * Work out how this household's speakers refer to their Spotify account (service id,
   * account serial number and account descriptor). These must be embedded in every
   * Spotify URI we hand to Sonos.
   */
  async spotifyAccount(force = false): Promise<SonosSpotifyAccount> {
    if (!force && this.spotifyAcct && Date.now() - this.spotifyAcct.at < 10 * 60_000) return this.spotifyAcct.acct;
    const descFor = (sid: number) => `SA_RINCON${sid * 256 + 7}_X_#Svc${sid * 256 + 7}-0-Token`;
    const done = (acct: SonosSpotifyAccount) => {
      this.spotifyAcct = { at: Date.now(), acct };
      return acct;
    };

    // 1. Explicit override.
    const envSid = Number(process.env.SPOTIFY_SONOS_SID);
    const envSn = Number(process.env.SPOTIFY_SONOS_SN);
    if (envSid > 0 && envSn >= 0 && process.env.SPOTIFY_SONOS_SN) {
      return done({ sid: envSid, sn: envSn, desc: process.env.SPOTIFY_SONOS_DESC || descFor(envSid), source: 'environment' });
    }

    // 2. Spotify items written by the Sonos app itself, in order of trust. Queues come last because
    //    they may also contain items BOMOB queued (which would repeat any earlier wrong guess).
    const seen = await this.spotifySightings();
    const bySource = (where: string) => seen.filter((x) => x.where === where && x.sn != null);
    for (const where of ['Sonos Favorites', 'Sonos Playlists']) {
      const best = bySource(where).sort((a, b) => b.count - a.count)[0];
      if (best) return done({ sid: best.sid, sn: best.sn!, desc: best.desc ?? descFor(best.sid), source: `found in ${where}` });
    }
    const sidHint = seen.find((x) => x.where !== 'a queue');

    // 3. The speaker's list of linked accounts (not available on every firmware).
    try {
      const res = await fetch(`http://${this.anyHost()}:1400/status/accounts`, { signal: AbortSignal.timeout(4000) });
      const xml = await res.text();
      for (const tag of xml.match(/<Account\b[^>]*>/g) ?? []) {
        const type = Number(/Type="(\d+)"/.exec(tag)?.[1]);
        const sn = Number(/SerialNum="(\d+)"/.exec(tag)?.[1]);
        if (/Deleted="1"/.test(tag) || Number.isNaN(sn)) continue;
        if (type === 3079 || type === 2311) {
          const sid = (type - 7) / 256;
          if (sidHint && sidHint.sid !== sid) continue;
          return done({ sid, sn, desc: sidHint?.desc ?? descFor(sid), source: 'speaker account list' });
        }
      }
    } catch {
      /* ignore */
    }

    // 4. Queues (less reliable, see above).
    const q = bySource('a queue').sort((a, b) => b.count - a.count)[0];
    if (q) return done({ sid: q.sid, sn: q.sn!, desc: q.desc ?? descFor(q.sid), source: 'found in a queue (less reliable; save a Spotify favourite in the Sonos app)' });

    // 5. Best guess for a current S2 system.
    if (sidHint) return done({ sid: sidHint.sid, sn: 1, desc: sidHint.desc ?? descFor(sidHint.sid), source: 'partly guessed (account number assumed to be 1)' });
    return done({ sid: 12, sn: 1, desc: descFor(12), source: 'guessed (save any Spotify playlist as a favourite in the Sonos app to detect it properly)' });
  }

  /** Every distinct Spotify account reference found on Sonos-created items (for detection and diagnostics). */
  private async spotifySightings(): Promise<{ where: string; sid: number; sn?: number; desc?: string; count: number; example: string }[]> {
    const raw: { where: string; uri: string; desc?: string; title: string }[] = [];
    const add = (where: string, objs: DidlObject[], descOf: (o: DidlObject) => string | undefined) => {
      for (const o of objs) if (o.uri && /spotify/i.test(o.uri)) raw.push({ where, uri: o.uri, desc: descOf(o), title: o.title });
    };
    try {
      add('Sonos Favorites', (await this.browseRaw('FV:2', 0, 500)).objs, (o) => parseDidlSingle(o.resMD)?.desc);
    } catch {
      /* ignore */
    }
    try {
      const lists = (await this.browseRaw('SQ:', 0, 20)).objs.slice(0, 8);
      for (const l of lists) add('Sonos Playlists', (await this.browseRaw(l.id, 0, 50)).objs, (o) => o.desc);
    } catch {
      /* ignore */
    }
    for (const t of this.topology) {
      const host = this.players.get(t.coordinator)?.host;
      if (!host) continue;
      try {
        const res = await soap(host, 'ContentDirectory', 'Browse', {
          ObjectID: 'Q:0', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 200, SortCriteria: '',
        });
        add('a queue', parseDidl(res.Result), (o) => o.desc);
      } catch {
        /* ignore */
      }
    }
    const groups = new Map<string, { where: string; sid: number; sn?: number; desc?: string; count: number; example: string }>();
    for (const r of raw) {
      const sid = Number(/[?&]sid=(\d+)/.exec(r.uri)?.[1]);
      if (!sid) continue;
      const snText = /[?&]sn=(\d+)/.exec(r.uri)?.[1];
      const sn = snText == null ? undefined : Number(snText);
      const desc = r.desc && /^SA_RINCON\d+_/.test(r.desc) ? r.desc : undefined;
      const key = `${r.where}|${sid}|${sn}|${desc}`;
      const g = groups.get(key);
      if (g) g.count++;
      else groups.set(key, { where: r.where, sid, sn, desc, count: 1, example: r.title });
    }
    return [...groups.values()];
  }

  /**
   * Diagnostic: the music services this household's speakers know about, how each signs in,
   * and (for Sonos Radio) whether its top-level menu can be opened from outside the Sonos app.
   */
  async musicServicesReport(probeId?: number) {
    const list = await this.services.list();
    const services = [...list]
      .map((s) => ({ id: s.id, name: s.name, auth: s.auth, ...(this.services.isLinked(s.id) ? { linked: true } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Try to open a service's top-level menu from outside the Sonos app.
    const menuTest = async (id: number) => {
      const svc = list.find((s) => s.id === id);
      if (!svc) return { id, found: false };
      const out: Record<string, unknown> = { id, name: svc.name, auth: svc.auth, linked: this.services.isLinked(id) };
      try {
        const menu = await this.services.menu(id, 'root', 0, 25);
        const items = menu.entries.map((i) => `${i.title}  [${i.itemType}]  ${i.id}`);
        out.menuTest = items.length ? { ok: true, total: menu.total, items } : { ok: false, error: 'The service answered, but with an empty menu' };
      } catch (err) {
        out.menuTest = { ok: false, error: describeError(err) };
      }
      if ((svc.auth === 'DeviceLink' || svc.auth === 'AppLink') && !this.services.isLinked(id)) {
        out.howToLink = `Open /api/services/${id}/link to link ${svc.name} to BOMOB`;
      }
      return out;
    };

    const sr = list.find((s) => /sonos radio/i.test(s.name)) ?? list.find((s) => s.id === 303);
    return {
      sonosRadio: sr ? await menuTest(sr.id) : { found: false },
      ...(probeId ? { probe: await menuTest(probeId) } : {}),
      hint: 'Add ?probe=<id> to this address to test any service’s menu, e.g. ?probe=259',
      services,
    };
  }

  async spotifyStatus() {
    return {
      configured: spotifyConfigured(),
      linked: spotifyLinked(),
      user: spotifyUser()?.name,
      accounts: spotifyAccounts().map((a) => a.name),
      sonosAccount: this.ready ? await this.spotifyAccount(true).catch((e) => ({ error: (e as Error).message })) : null,
      seenOnSonosItems: this.ready ? await this.spotifySightings().catch(() => []) : [],
    };
  }
}
