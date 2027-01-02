// Mirrors the bridge's API types (server/src/sonos.ts).

export interface TrackInfo {
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  art?: string;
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
  id: string;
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

export interface Snapshot {
  ready: boolean;
  status: string;
  groups: GroupState[];
  rooms: { id: string; name: string }[];
}

export interface PlayRef {
  uri: string;
  meta: string;
  stream: boolean;
  title: string;
}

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
  /** An explanatory card shown above the list, optionally with a button (e.g. "Connect Spotify"). */
  notice?: { text: string; action?: NoticeAction; actions?: NoticeAction[] };
  /** A small line below the list (e.g. "Connected as … · Disconnect"). */
  footer?: { text: string; action?: NoticeAction; actions?: NoticeAction[] };
}

/** A button that opens `href`, or switches this phone to the Spotify account `select`. */
export interface NoticeAction {
  label: string;
  href?: string;
  confirm?: string;
  select?: string;
}

export interface QueueItem {
  position: number;
  title: string;
  artist?: string;
  album?: string;
  art?: string;
  duration?: number;
}

export type PlayAction = 'now' | 'next' | 'replace' | 'end';
export type Tab = 'rooms' | 'music' | 'queue' | 'playing';
