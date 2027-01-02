# BOMOB

A self-hosted, tabbed web app (PWA) for controlling the Sonos® speakers on your home network.
It brings back the simple four-tab layout of **ROOMS / MUSIC / QUEUE / PLAYING**, with one firm rule:
**nothing starts playing until you choose what should happen.**

A small Docker container (the "bridge") talks to your speakers over your local network and serves the app.
You open it on your phone, add it to your home screen, and it works like an app.

> BOMOB is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Sonos, Inc.
> Sonos is a trademark of Sonos, Inc.

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/phone-playing.png" alt="BOMOB on a phone: the PLAYING tab with large artwork, track details, controls and up next" width="260"><br><sub>Phone: PLAYING</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/tablet-landscape.png" alt="BOMOB on a tablet in landscape: rooms on the left, now playing in the middle, the queue on the right" width="560"><br><sub>Tablet (landscape): rooms, now playing and the queue side by side</sub></td>
  </tr>
</table>

## Features (phase 1)

**ROOMS**
- Every room or group is shown as a bar with its artwork, what's playing, play/pause, previous/next, volume and a link button.
- Tap a bar to select it. It gets a red outline and its name appears at the top. The other tabs control the selected room.
- Drag the ⋮⋮ handle to reorder. The order is saved on the bridge, so every device sees the same order.
- The link button opens a checklist for grouping and ungrouping rooms.

**MUSIC**
- Browse Sonos Favorites, **Spotify** (your playlists, saved albums, liked songs, followed artists, recently played), Sonos Playlists and your Music Library (artists, albums, songs, genres, composers, imported playlists, folders).
- Search across Spotify, favorites, playlists and the library.
- Tapping an album, playlist or artist only opens it. Choosing anything to play **always** asks:
  *Play now*, *Play next*, *Replace queue*, or *Add to end of queue*.
  (Radio stations can only be played directly, so they just offer *Play now*.)
- Tip: anything saved as a Sonos Favorite in the Sonos app can be played from here, even without setting up Spotify below.

**QUEUE**
- Clear **Shuffle** on/off and **Repeat** off/all/one buttons.
- **Edit** mode: drag to reorder, tap the bin to remove, or clear the whole queue (asks you to confirm).
- Tap a track to jump to it.

**PLAYING**
- Large artwork with a soft glow behind it, the track title, and a progress bar you can drag to seek.
- Tap the title to slide up a details panel (album, artist, year, genre, track number, source…), with a clear **CLOSE PANEL** button.
- Previous / Play-Pause / Next, a queue shortcut, and the up-next track.

**Tablets** (held sideways)
- ROOMS stays on screen as a column on the left; the tab bar shows MUSIC / QUEUE / PLAYING.
- On PLAYING, the queue button shows or hides the queue as a right-hand column (remembered per device);
  with the queue hidden, the artwork and controls sit side by side.
- Kicks in from about 800 × 480 screen points, so most 8"–10" tablets qualify; the queue column needs about 1100 points of width. In portrait, tablets use the phone layout.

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

### Spotify (optional)

BOMOB searches and browses Spotify with **your own** free Spotify developer app. Playback then goes through the
Spotify account that is already added in the Sonos app. There's no separate Spotify login on the speakers, and no client secret to keep.

1. Go to <https://developer.spotify.com/dashboard>, sign in, and choose **Create app**.
   - **Redirect URI:** `https://<your BOMOB address>/api/spotify/callback` (for example `https://bomob.example.com/api/spotify/callback`).
     Spotify requires HTTPS here, so use the address you set up in your reverse proxy.
   - **Which API/SDKs:** tick **Web API**. Save.
2. Open the app's **Settings** and copy the **Client ID**. You don't need the client secret.
3. Under **User Management**, add the Spotify account you'll connect with (apps in development mode only work for listed users).
4. Next to `docker-compose.yml`, copy `.env.example` to `.env` and paste in the Client ID, then run `docker compose up -d`:
   ```bash
   cp .env.example .env
   nano .env          # SPOTIFY_CLIENT_ID=your-client-id
   ```
   `.env` is ignored by git, so it survives updates.
5. Open BOMOB **through its HTTPS address**, go to **MUSIC → Spotify → Connect Spotify**, and approve.
   Every device in the house then shares that connection.

**More than one Spotify account.** Family or friends can connect their own Spotify account to browse *their* playlists, albums and liked songs:

1. Add their Spotify email under **User Management** in your Spotify developer app (development-mode apps only allow listed users, and Spotify limits how many).
2. On their phone, open **MUSIC → Spotify** and tap **Add another account** at the bottom. They sign in on Spotify's page (use *Not you?* if it shows someone else).
3. Each phone remembers which account it browses with; **Switch to …** at the bottom of the Spotify page changes it. Nothing on the other phones changes.

The speakers still play through the Spotify account linked in the Sonos app. Songs, albums, artists and public playlists
work from any account. Someone else's *private* playlists may not play, because the Sonos-linked account can't see them.

**Spotify troubleshooting**

- *"Invalid redirect URI"* on Spotify's page: the Redirect URI in the Spotify dashboard must match exactly what BOMOB sends,
  which is `https://<the address in your browser>/api/spotify/callback`. If they differ (for example behind an unusual proxy setup),
  set `SPOTIFY_REDIRECT_URI` to the URI you registered.
- *Playing fails, or only 30 seconds of each track plays*: Sonos was given the wrong account number for your Spotify account.
  BOMOB has to know how your speakers refer to it. Open `https://<your BOMOB address>/api/spotify/status`:
  `sonosAccount` shows what's being used and where it came from, and `seenOnSonosItems` lists every Spotify account reference found on
  your favorites, Sonos playlists and queues. If `source` doesn't say *found in Sonos Favorites*, save any Spotify playlist as a favourite
  in the Sonos app, then restart the container. If several accounts show up, put the right `sid` and `sn` into `.env` as
  `SPOTIFY_SONOS_SID` and `SPOTIFY_SONOS_SN`.
- Spotify no longer lets apps like this open Spotify-made playlists (e.g. Discover Weekly). Save them as a Sonos Favorite to play them from BOMOB.
- *Liked Songs* can be browsed and played track by track, but not yet played all at once.

### Other music services (experimental)

`https://<your BOMOB address>/api/services` lists the music services your speakers offer and how each one signs in.
Add `?probe=<id>` to test whether a service's menu can be opened. Services that need a one-time link
(for example Sonos Radio) can be linked at `/api/services/<id>/link`. BOMOB stores that link in its data folder,
never on the speakers. (Sonos Radio advertises linking but refuses it from apps other than Sonos's own, so it isn't available; its stations still play from Sonos Favorites.)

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
| `SPOTIFY_CLIENT_ID` | – | Client ID of your Spotify developer app; enables Spotify browse and search. |
| `SPOTIFY_REDIRECT_URI` | *(auto)* | Override the sign-in callback address, if auto-detection doesn't match what you registered. |
| `SPOTIFY_SONOS_SID` / `SPOTIFY_SONOS_SN` | *(auto)* | Override the detected Spotify service id / account number used by your speakers. |
| `RADIO_SERVICES` | – | *Experimental, off by default:* Sonos music-service ids to list under MUSIC → Radio (e.g. `259,261,268`). Browsing works, but speakers currently refuse to play the stations. |
| `DATA_DIR` | `/data` | Where settings (room order, Spotify sign-in) are stored. |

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

- Spotify: play Liked Songs as a whole, artist radio.
- Other streaming services, sleep timer, alarms, EQ.
- Additional lookups for track details (e.g. MusicBrainz) where the music source provides little.

## License

MIT, see [LICENSE](LICENSE).
