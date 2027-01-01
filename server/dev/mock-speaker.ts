// A fake Sonos speaker on 127.0.0.1:1400 so you can develop the bridge and UI without real hardware.
// Run: npm run mock   (then in another terminal: npm run dev:mock)
import { createServer } from 'node:http';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"';
const didl = (inner: string) => `<DIDL-Lite ${NS}>${inner}</DIDL-Lite>`;
const track = (n: number) => `<item id="Q:0/${n}" parentID="Q:0"><res duration="0:0${3 + (n % 3)}:1${n}">x-file-cifs://nas/music/${n}.flac</res><upnp:albumArtURI>/getaa?u=x-file-cifs%3a%2f%2fnas%2f${n}.flac&amp;v=1</upnp:albumArtURI><dc:title>${n === 2 ? "Supercalifragilisticexpialidocious_Extended_Twelve-Inch_Remix (featuring Somebody With A Very Long Name Indeed)" : `Song ${n} &amp; more`}</dc:title><upnp:class>object.item.audioItem.musicTrack</upnp:class><dc:creator>Artist ${n}</dc:creator><upnp:album>Album ${n}</upnp:album><upnp:originalTrackNumber>${n}</upnp:originalTrackNumber><dc:date>201${n}-01-01</dc:date></item>`;
let playMode = 'NORMAL';
let queue = [1, 2, 3, 4, 5];

const topo = `<ZoneGroupState><ZoneGroups><ZoneGroup Coordinator="RINCON_K" ID="RINCON_K:1"><ZoneGroupMember UUID="RINCON_K" Location="http://127.0.0.1:1400/xml/device_description.xml" ZoneName="Kitchen"/><ZoneGroupMember UUID="RINCON_L" Location="http://127.0.0.1:1400/xml/device_description.xml" ZoneName="Lounge"/></ZoneGroup><ZoneGroup Coordinator="RINCON_D" ID="RINCON_D:2"><ZoneGroupMember UUID="RINCON_D" Location="http://127.0.0.1:1400/xml/device_description.xml" ZoneName="Deck"/></ZoneGroup></ZoneGroups></ZoneGroupState>`;
function respond(action: string, args: Record<string, string>): Record<string, string | number> {
  switch (action) {
    case 'GetZoneGroupState': return { ZoneGroupState: topo };
    case 'GetTransportInfo': return { CurrentTransportState: 'PLAYING', CurrentTransportStatus: 'OK', CurrentSpeed: '1' };
    case 'GetPositionInfo': return { Track: 2, TrackDuration: '0:04:12', TrackMetaData: didl(track(2)), TrackURI: 'x-file-cifs://nas/music/2.flac', RelTime: '0:01:05' };
    case 'GetMediaInfo': return { NrTracks: queue.length, CurrentURI: 'x-rincon-queue:RINCON_K#0', CurrentURIMetaData: '' };
    case 'GetTransportSettings': return { PlayMode: playMode };
    case 'GetCurrentTransportActions': return { Actions: 'Set, Stop, Pause, Play, X_DLNA_SeekTime, Next, X_DLNA_SeekTrackNr, Previous' };
    case 'GetGroupVolume': return { CurrentVolume: 30 };
    case 'GetGroupMute': return { CurrentMute: 0 };
    case 'GetVolume': return { CurrentVolume: 25 };
    case 'GetMute': return { CurrentMute: 0 };
    case 'ListAvailableServices': return {
      AvailableServiceDescriptorList: '<Services><Service Id="303" Name="Sonos Radio" Version="1.1" Uri="http://127.0.0.1:9998/smapi" SecureUri="http://127.0.0.1:9998/smapi" ContainerType="MService" Capabilities="1234"><Policy Auth="DeviceLink" PollInterval="30"/></Service><Service Id="12" Name="Spotify" Version="1.1" Uri="https://spotify-v5.ws.sonos.com/smapi" SecureUri="https://spotify-v5.ws.sonos.com/smapi" ContainerType="MService" Capabilities="1"><Policy Auth="AppLink" PollInterval="30"/></Service><Service Id="259" Name="Triple M" Version="1.1" Uri="http://127.0.0.1:9997/smapi" SecureUri="http://127.0.0.1:9997/smapi" ContainerType="MService" Capabilities="1"><Policy Auth="Anonymous"/></Service><Service Id="261" Name="Hit Network" Version="1.1" Uri="http://127.0.0.1:9997/smapi" SecureUri="http://127.0.0.1:9997/smapi" ContainerType="MService" Capabilities="1"><Policy Auth="Anonymous"/></Service><Service Id="268" Name="myTuner Radio" Version="1.1" Uri="http://127.0.0.1:9997/smapi" SecureUri="http://127.0.0.1:9997/smapi" ContainerType="MService" Capabilities="1"><Policy Auth="Anonymous"/></Service><Service Id="254" Name="TuneIn" Version="1.1" Uri="http://x" SecureUri="https://x" ContainerType="MService" Capabilities="1"><Policy Auth="Anonymous"/></Service></Services>',
      AvailableServiceTypeList: '3079,77575',
      AvailableServiceListVersion: 'RINCON_1',
    };
    case 'GetString': return { StringValue: args.VariableName === 'R_TrialZPSerial' ? '00-0E-58-00-00-01:A' : '' };
    case 'GetHouseholdID': return { CurrentHouseholdID: 'Sonos_mockHousehold' };
    case 'SetAVTransportURI': if (args.CurrentURI?.includes('REFUSE')) throw new Error('refuse'); return {};
    case 'SetPlayMode': playMode = args.NewPlayMode; return {};
    case 'AddURIToQueue': return { FirstTrackNumberEnqueued: 3, NumTracksAdded: 10, NewQueueLength: 15 };
    case 'RemoveTrackRangeFromQueue': queue.splice(Number(args.StartingIndex) - 1, 1); return { NewUpdateID: 9 };
    case 'Browse': {
      const id = args.ObjectID; const start = Number(args.StartingIndex); const count = Number(args.RequestedCount);
      if (id === 'Q:0') { const page = queue.slice(start, start + count); return { Result: didl(page.map(track).join('')), NumberReturned: page.length, TotalMatches: queue.length, UpdateID: 7 + (5 - queue.length) }; }
      if (id === 'FV:2') return { Result: didl(`<item id="FV:2/1" parentID="FV:2"><dc:title>Triple J</dc:title><upnp:class>object.itemobject.item.sonos-favorite</upnp:class><res>x-sonosapi-stream:s14796?sid=254&amp;flags=8224</res><r:description>TuneIn Station</r:description><r:resMD>${esc(didl('<item id="F00092020s14796" parentID="L"><dc:title>Triple J</dc:title><upnp:class>object.item.audioItem.audioBroadcast</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON65031_</desc></item>'))}</r:resMD></item><item id="FV:2/2" parentID="FV:2"><dc:title>Chill Mix</dc:title><upnp:class>object.itemobject.item.sonos-favorite</upnp:class><res>x-rincon-cpcontainer:1006206cspotify%3aplaylist%3aabc?sid=12&amp;flags=8300&amp;sn=3</res><r:description>Spotify Playlist</r:description><r:resMD>${esc(didl('<item id="1006206cspotify%3aplaylist%3aabc" parentID="x"><dc:title>Chill Mix</dc:title><upnp:class>object.container.playlistContainer</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON3079_X_#Svc3079-0-Token</desc></item>'))}</r:resMD></item>`), NumberReturned: 2, TotalMatches: 2, UpdateID: 1 };
      if (id.startsWith('A:ALBUM')) return { Result: didl(`<container id="A:ALBUM/Currents" parentID="A:ALBUM"><dc:title>Currents</dc:title><upnp:class>object.container.album.musicAlbum</upnp:class><res>x-rincon-playlist:RINCON_K#A:ALBUM/Currents</res><dc:creator>Tame Impala</dc:creator></container>`), NumberReturned: 1, TotalMatches: 1, UpdateID: 1 };
      return { Result: didl(''), NumberReturned: 0, TotalMatches: 0, UpdateID: 1 };
    }
    default: return {};
  }
}
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url?.startsWith('/getaa')) { res.setHeader('Content-Type', 'image/png'); res.end(Buffer.from('89504e470d0a1a0a', 'hex')); return; }
    const action = /#(\w+)"?$/.exec(String(req.headers.soapaction))?.[1] ?? '?';
    const args: Record<string, string> = {};
    for (const m of body.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) args[m[1]] = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    if (!action.startsWith('Get') && action !== 'Browse') console.log(`  [speaker] ${action} ${JSON.stringify(args).slice(0, 160)}`);
    let out: Record<string, string | number>;
    try {
      out = respond(action, args);
    } catch {
      res.statusCode = 500;
      res.end('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><detail><UPnPError><errorCode>714</errorCode></UPnPError></detail></s:Fault></s:Body></s:Envelope>');
      return;
    }
    const xml = Object.entries(out).map(([k, v]) => `<${k}>${esc(String(v))}</${k}>`).join('');
    res.setHeader('Content-Type', 'text/xml');
    res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="x">${xml}</u:${action}Response></s:Body></s:Envelope>`);
  });
}).listen(1400, '127.0.0.1', () => console.log('mock speaker on :1400'));
