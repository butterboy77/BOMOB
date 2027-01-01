# BOMOB

A self-hosted, tabbed web app (PWA) for controlling the Sonos® speakers on your home network.
It brings back the simple four-tab layout of **ROOMS / MUSIC / QUEUE / PLAYING**, with one firm rule:
**nothing starts playing until you choose what should happen.**

A small Docker container (the "bridge") talks to your speakers over your local network and serves the app.
You open it on your phone, add it to your home screen, and it works like an app.

> BOMOB is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Sonos, Inc.
> Sonos is a trademark of Sonos, Inc.

## Features (phase 1)

**ROOMS**
- Every room or group is shown as a bar with its artwork, what's playing, play/pause, previous/next, volume and a link button.
- Tap a bar to select it. It gets a red outline and its name appears at the top. The other tabs control the selected room.
- Drag the ⋮⋮ handle to reorder. The order is saved on the bridge, so every device sees the same order.
- The link button opens a checklist for grouping and ungrouping rooms.

**MUSIC**
- Browse Sonos Favorites, Sonos Playlists and your Music Library (artists, albums, songs, genres, composers, imported playlists, folders).
- Search across favorites, playlists and the library.
- Tapping an album, playlist or artist only opens it. Choosing anything to play **always** asks:
  *Play now*, *Play next*, *Replace queue*, or *Add to end of queue*.
  (Radio stations can only be played directly, so they just offer *Play now*.)
- Tip: anything saved as a Sonos Favorite in the Sonos app, including Spotify playlists and albums, can be played from here.

**QUEUE**
- Clear **Shuffle** on/off and **Repeat** off/all/one buttons.
- **Edit** mode: drag to reorder, tap the bin to remove, or clear the whole queue (asks you to confirm).
- Tap a track to jump to it.

**PLAYING**
- Large artwork with a soft glow behind it, the track title, and a progress bar you can drag to seek.
- Tap the title to slide up a details panel (album, artist, year, genre, track number, source…), with a clear **CLOSE PANEL** button.
- Previous / Play-Pause / Next, a queue shortcut, and the up-next track.

**Volume pop-up** (from ROOMS or PLAYING)
- A group slider plus a slider for each room. A single room shows only its own slider.
- A tap never jumps the volume. The **−/+** ends step by 2 (hold to repeat), tapping the track steps by 2 towards your tap, and dragging moves relative to where your finger started.
- Mute buttons. Closes itself after 6 seconds of inactivity; the bar along the bottom shows the time left.

## Installing (Docker)

Requirements: a Linux server on the same network as your speakers (Debian, CasaOS, Unraid, a Raspberry Pi…) with Docker and Docker Compose.

```bash
git clone <this repository> bomob    # or copy the project folder to the server
cd bomob
docker compose up -d --build
```

Open `http://<server-ip>:8787` on your phone. Speakers are found automatically within a few seconds.

**Host networking is required.** Sonos discovery uses multicast, and speakers send change notifications back
to the bridge. Neither works through Docker's default bridge network. The included `docker-compose.yml` already uses
`network_mode: host`.

### CasaOS

CasaOS runs standard Docker, so the easiest route is SSH:

1. Copy this folder to the server (e.g. `scp -r bomob user@server:~/`, or via a network share).
2. `cd ~/bomob && docker compose up -d --build`.
3. The container then appears in the CasaOS dashboard.

To update later: replace the files and run `docker compose up -d --build` again.

### HTTPS and "Add to Home Screen" (recommended)

Phones only install a web app over HTTPS. Put BOMOB behind your reverse proxy. For example, with **Nginx Proxy Manager**:

- Forward to `http://<server-ip>:8787`.
- Turn on **Websockets Support**. Live updates need it.
- Request an SSL certificate (Let's Encrypt), and enable Force SSL.

Then open the HTTPS address on your phone and choose *Add to Home Screen* (iOS: Share → Add to Home Screen).

### Configuration

All settings are optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | Port the app and API listen on. |
| `SONOS_HOST` | *(discovery)* | IP of any one speaker, to skip discovery. Comma-separate several as fall-backs. |
| `SONOS_LISTENER_HOST` | *(auto)* | The server's LAN IP that speakers should send events to. Set this if live updates are slow and your server has several network interfaces (Docker, VPNs…). |
| `SONOS_LISTENER_PORT` | `6329` | Port for speaker event callbacks. It must be reachable from the speakers. |
| `SONOS_DISABLE_EVENTS` | – | Set to `1` to rely on polling only. |
| `POLL_INTERVAL_MS` | `4000` | Background refresh interval (a fall-back; events make updates instant). |
| `QUEUE_MAX` | `2000` | Maximum number of queue items sent to the app. |
| `DATA_DIR` | `/data` | Where settings (room order) are stored. |

The volume step (2) and the pop-up timeout (6 s) are constants in [`client/src/lib/config.ts`](client/src/lib/config.ts).

## Development

```bash
# terminal 1 – a fake speaker, so no hardware is needed
cd server && npm install && npm run mock
# terminal 2 – the bridge, pointed at the fake speaker
cd server && npm run dev:mock        # or `npm run dev` to use real speakers
# terminal 3 – the app with hot reload (proxies /api and /ws to the bridge)
cd client && npm install && npm run dev
```

Then open the URL Vite prints.

Project layout:

```
server/   Node + TypeScript bridge: discovery, state, SOAP/UPnP control, REST + WebSocket API, serves the PWA
client/   Svelte 5 + Vite PWA
  src/tabs/         the four tabs
  src/components/   volume pop-up, play-options sheet, group sheet, background, ...
```

How it works: the bridge finds one speaker, reads the household layout from it, and subscribes to speaker events.
It keeps an up-to-date picture of every group (track, position, volumes, shuffle/repeat, next track) and pushes it to
every open app over a WebSocket. Commands are plain JSON `POST`s to `/api/...`.

## Roadmap

- Phase 2: Spotify and other streaming services (browse and search), sleep timer, alarms, EQ.
- Additional lookups for track details (e.g. MusicBrainz) where the music source provides little.

## License

MIT, see [LICENSE](LICENSE).
