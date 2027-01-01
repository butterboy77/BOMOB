/**
 * DIDL-Lite parsing/building. DIDL is the XML format Sonos uses for all metadata
 * (tracks, albums, favorites, queue items, "now playing").
 */
import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  removeNSPrefix: false,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: { enabled: true, maxExpandedLength: 50_000_000, maxTotalExpansions: 10_000_000 },
  htmlEntities: true,
  isArray: (name) => name === 'item' || name === 'container',
});

export interface DidlObject {
  id: string;
  parentId: string;
  isContainer: boolean;
  upnpClass: string;
  title: string;
  creator?: string;
  album?: string;
  albumArtist?: string;
  artUri?: string; // raw, may be relative to the speaker
  uri?: string;
  protocolInfo?: string;
  duration?: number; // seconds
  resMD?: string; // raw DIDL of the referenced item (favorites)
  streamContent?: string; // radio "now playing" text
  radioShow?: string;
  date?: string;
  genre?: string;
  trackNumber?: number;
  description?: string;
  /** Sonos service account descriptor, e.g. SA_RINCON2311_X_#Svc2311-0-Token (needed for service tracks). */
  desc?: string;
}

function text(v: unknown): string | undefined {
  if (v == null) return undefined;
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') return text((v as Record<string, unknown>)['#text']);
  const s = String(v).trim();
  return s.length ? s : undefined;
}

/** Parse "H:MM:SS" / "H:MM:SS.mmm" into seconds. Returns 0 for "NOT_IMPLEMENTED" etc. */
export function parseTime(v: string | undefined): number {
  if (!v) return 0;
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/.exec(v.trim());
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function toObject(node: Record<string, unknown>, isContainer: boolean): DidlObject {
  const res = Array.isArray(node.res) ? node.res[0] : node.res;
  const resObj = res && typeof res === 'object' ? (res as Record<string, unknown>) : undefined;
  const trackNo = text(node['upnp:originalTrackNumber']);
  return {
    id: String(node.id ?? ''),
    parentId: String(node.parentID ?? ''),
    isContainer,
    upnpClass: text(node['upnp:class']) ?? '',
    title: text(node['dc:title']) ?? '',
    creator: text(node['dc:creator']) ?? text(node['upnp:artist']),
    album: text(node['upnp:album']),
    albumArtist: text(node['r:albumArtist']),
    artUri: text(node['upnp:albumArtURI']),
    uri: resObj ? text(resObj['#text']) : text(res),
    protocolInfo: resObj ? text(resObj.protocolInfo) : undefined,
    duration: resObj ? parseTime(text(resObj.duration)) || undefined : undefined,
    resMD: text(node['r:resMD']),
    streamContent: text(node['r:streamContent']),
    radioShow: text(node['r:radioShowMd']),
    date: text(node['dc:date']),
    genre: text(node['upnp:genre']),
    trackNumber: trackNo ? Number(trackNo) || undefined : undefined,
    description: text(node['r:description']) ?? text(node['dc:description']),
    desc: text(node.desc),
  };
}

/** Parse a DIDL-Lite document into its items and containers (in document order: containers first). */
export function parseDidl(xml: string | undefined): DidlObject[] {
  if (!xml || !xml.trim().startsWith('<')) return [];
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const root = doc['DIDL-Lite'] as Record<string, unknown> | undefined;
  if (!root || typeof root !== 'object') return [];
  const containers = ((root.container as Record<string, unknown>[]) ?? []).map((c) => toObject(c, true));
  const items = ((root.item as Record<string, unknown>[]) ?? []).map((i) => toObject(i, false));
  return [...containers, ...items];
}

export function parseDidlSingle(xml: string | undefined): DidlObject | undefined {
  return parseDidl(xml)[0];
}

const DIDL_OPEN =
  '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" ' +
  'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Build minimal metadata for an item from the local library / Sonos playlists. */
export function buildMetadata(
  obj: Pick<DidlObject, 'id' | 'parentId' | 'title' | 'upnpClass' | 'desc'>,
  /** Streaming-service metadata always uses <item>, even for albums/playlists. */
  tag: 'item' | 'container' = obj.upnpClass.startsWith('object.container') ? 'container' : 'item',
): string {
  return (
    DIDL_OPEN +
    `<${tag} id="${esc(obj.id)}" parentID="${esc(obj.parentId)}" restricted="true">` +
    `<dc:title>${esc(obj.title)}</dc:title><upnp:class>${esc(obj.upnpClass)}</upnp:class>` +
    `<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">${esc(obj.desc ?? 'RINCON_AssociatedZPUDN')}</desc>` +
    `</${tag}></DIDL-Lite>`
  );
}
