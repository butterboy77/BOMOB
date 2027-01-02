import express, { NextFunction, Request, Response } from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import { SonosSystem, PlayAction, PlayRef, Repeat, UserError } from './sonos.js';
import { loadSettings } from './store.js';
import { spotifyContext, spotifyHandleCallback, spotifyLoginUrl, spotifyUnlink } from './spotify.js';

const PORT = Number(process.env.PORT ?? 8787);
const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(process.env.PUBLIC_DIR ?? join(here, '..', 'public'));

loadSettings();
const sonos = new SonosSystem();
const app = express();
app.disable('x-powered-by');
// Behind a reverse proxy (e.g. Nginx Proxy Manager) so we can see the public https:// address.
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));
// Each phone can browse Spotify as a different connected account.
app.use((req, _res, next) => spotifyContext.run(req.get('x-spotify-user') || undefined, next));

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res)
    .then((out) => {
      if (!res.headersSent) res.json(out ?? { ok: true });
    })
    .catch(next);
};

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new HttpError(400, `Missing ${name}`);
  return v;
};
const num = (v: unknown, name: string): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `Invalid ${name}`);
  return n;
};
const optBool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const optNum = (v: unknown): number | undefined => (v == null ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ------------------------------------------------------------------ API

app.get('/api/state', wrap(async () => sonos.snapshot()));

app.get(
  '/api/browse',
  wrap(async (req) => sonos.browse(String(req.query.id ?? 'root'), Number(req.query.start ?? 0) || 0, Number(req.query.count ?? 100) || 100)),
);

app.get('/api/search', wrap(async (req) => ({ sections: await sonos.search(String(req.query.q ?? '')) })));

app.get('/api/groups/:id/queue', wrap(async (req) => sonos.getQueue(String(req.params.id))));

app.post(
  '/api/groups/:id/transport',
  wrap(async (req) => {
    const action = str(req.body?.action, 'action');
    if (!['play', 'pause', 'toggle', 'next', 'previous'].includes(action)) throw new HttpError(400, 'Invalid action');
    await sonos.transport(String(req.params.id), action as 'play');
  }),
);

app.post('/api/groups/:id/seek', wrap(async (req) => sonos.seek(String(req.params.id), num(req.body?.position, 'position'))));

app.post(
  '/api/groups/:id/playmode',
  wrap(async (req) => {
    const repeat = req.body?.repeat as Repeat | undefined;
    if (repeat != null && !['none', 'all', 'one'].includes(repeat)) throw new HttpError(400, 'Invalid repeat');
    await sonos.setPlayMode(String(req.params.id), { shuffle: optBool(req.body?.shuffle), repeat });
  }),
);

app.post(
  '/api/groups/:id/volume',
  wrap(async (req) => sonos.setGroupVolume(String(req.params.id), { volume: optNum(req.body?.volume), muted: optBool(req.body?.muted) })),
);

app.post(
  '/api/rooms/:id/volume',
  wrap(async (req) => sonos.setRoomVolume(String(req.params.id), { volume: optNum(req.body?.volume), muted: optBool(req.body?.muted) })),
);

app.post(
  '/api/groups/:id/members',
  wrap(async (req) => {
    const members = req.body?.members;
    if (!Array.isArray(members)) throw new HttpError(400, 'members must be an array');
    await sonos.setGroupMembers(String(req.params.id), members.map(String));
  }),
);

app.post(
  '/api/groups/:id/play',
  wrap(async (req) => {
    const item = req.body?.item as PlayRef | undefined;
    const action = str(req.body?.action, 'action') as PlayAction;
    if (!item || typeof item.uri !== 'string' || typeof item.meta !== 'string') throw new HttpError(400, 'Invalid item');
    if (!['now', 'next', 'replace', 'end'].includes(action)) throw new HttpError(400, 'Invalid action');
    const smapi =
      item.smapi && Number.isFinite(Number(item.smapi.sid)) && typeof item.smapi.id === 'string'
        ? { sid: Number(item.smapi.sid), id: item.smapi.id }
        : undefined;
    await sonos.playItem(String(req.params.id), { uri: item.uri, meta: item.meta, stream: !!item.stream, title: String(item.title ?? ''), smapi }, action);
  }),
);

app.post('/api/groups/:id/queue/play', wrap(async (req) => sonos.playQueuePosition(String(req.params.id), num(req.body?.position, 'position'))));
app.post(
  '/api/groups/:id/queue/move',
  wrap(async (req) => sonos.moveQueueItem(String(req.params.id), num(req.body?.from, 'from'), num(req.body?.to, 'to'))),
);
app.post(
  '/api/groups/:id/queue/remove',
  wrap(async (req) => {
    const positions = req.body?.positions;
    if (!Array.isArray(positions)) throw new HttpError(400, 'positions must be an array');
    await sonos.removeQueueItems(String(req.params.id), positions.map((p: unknown) => num(p, 'position')));
  }),
);
app.post('/api/groups/:id/queue/clear', wrap(async (req) => sonos.clearQueue(String(req.params.id))));

app.post(
  '/api/order',
  wrap(async (req) => {
    const ids = req.body?.groupIds;
    if (!Array.isArray(ids)) throw new HttpError(400, 'groupIds must be an array');
    await sonos.setGroupOrder(ids.map(String));
  }),
);

/** Album art proxy: speakers serve art over plain HTTP, which an HTTPS PWA can't load directly. */
app.get('/api/art', async (req, res) => {
  let target: URL;
  try {
    target = new URL(String(req.query.u ?? ''));
  } catch {
    res.status(400).end();
    return;
  }
  if (!sonos.isProxyableArt(target)) {
    res.status(403).end();
    return;
  }
  try {
    const upstream = await fetch(target, { signal: AbortSignal.timeout(8000) });
    const type = upstream.headers.get('content-type') ?? '';
    if (!upstream.ok || !upstream.body || !type.startsWith('image/')) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).pipe(res);
  } catch {
    if (!res.headersSent) res.status(504).end();
  }
});

// ------------------------------------------------------------------ Spotify sign-in

app.get('/api/spotify/status', wrap(async () => sonos.spotifyStatus()));

/** Diagnostic: music services offered by the speakers, and whether Sonos Radio can be browsed. */
app.get('/api/services', wrap(async (req) => sonos.musicServicesReport(Number(req.query.probe) || undefined)));

// ---- Experimental: link a music service (e.g. Sonos Radio) to BOMOB. Simple pages usable from a phone.
const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#050507;color:#fff;max-width:560px;margin:0 auto;padding:28px 20px;line-height:1.5}
a.btn,button{display:inline-block;margin:10px 10px 0 0;padding:12px 18px;border-radius:12px;background:#ff2d55;color:#fff;text-decoration:none;font-weight:700;border:0;font-size:16px}
a.sec{background:transparent;border:1.5px solid rgba(255,255,255,.4)}code{font-size:22px;font-weight:800;letter-spacing:.1em;background:#1b1b22;padding:6px 10px;border-radius:8px}
.err{border:1px solid #ff2d55;background:rgba(255,45,85,.12);padding:12px;border-radius:10px}li{margin:4px 0}small{color:rgba(255,255,255,.6)}</style></head><body>${body}</body></html>`;
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

app.get('/api/services/:id/link', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const l = await sonos.services.startLink(id);
    res.send(page(`Link ${esc(l.service)}`, `<h2>Link ${esc(l.service)} to BOMOB</h2>
<p>1. Open the ${esc(l.service)} approval page and sign in with your account.</p>
${l.showLinkCode ? `<p>If it asks for a code, enter: <code>${esc(l.linkCode)}</code></p>` : ''}
<a class="btn" href="${esc(l.regUrl)}" target="_blank" rel="noopener">Open approval page</a>
<p style="margin-top:28px">2. When you've approved it, come back here and tap:</p>
<a class="btn sec" href="/api/services/${id}/link/finish">I've approved it, continue</a>
<p><small>Link page: ${esc(l.regUrl)}</small></p>`));
  } catch (err) {
    res.status(400).send(page('Link failed', `<h2>Couldn't start linking</h2><p class="err">${esc((err as Error).message)}</p>`));
  }
});

app.get('/api/services/:id/link/finish', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const done = await sonos.services.finishLink(id);
    let menu = '';
    try {
      const m = await sonos.services.menu(id, 'root', 0, 25);
      menu = `<p>Top-level menu (${m.total} items):</p><ul>${m.entries.map((e) => `<li>${esc(e.title)} <small>[${esc(e.itemType)}]</small></li>`).join('')}</ul>`;
    } catch (err) {
      menu = `<p class="err">Linked, but opening the menu failed: ${esc((err as Error).message)}</p>`;
    }
    res.send(page('Linked', `<h2>${esc(done.service)} is linked${done.nickname ? ` (${esc(done.nickname)})` : ''}</h2>${menu}<a class="btn sec" href="/">Back to BOMOB</a>`));
  } catch (err) {
    res.status(400).send(page('Not linked yet', `<h2>Not linked yet</h2><p class="err">${esc((err as Error).message)}</p>
<a class="btn" href="/api/services/${id}/link/finish">Try again</a><a class="btn sec" href="/api/services/${id}/link">Start over</a>`));
  }
});

app.get('/api/services/:id/menu', wrap(async (req) => sonos.services.menu(Number(req.params.id), String(req.query.item ?? 'root'), Number(req.query.index ?? 0) || 0)));

const backToApp = (res: Response, params: Record<string, string>) => res.redirect(`/?${new URLSearchParams(params)}`);

app.get('/api/spotify/login', (req, res) => {
  const redirectUri = process.env.SPOTIFY_REDIRECT_URI || `${req.protocol}://${req.get('host')}/api/spotify/callback`;
  const u = new URL(redirectUri);
  const loopback = u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !loopback) {
    backToApp(res, { spotify: 'error', message: 'Spotify only allows sign-in from an https:// address. Open BOMOB through your reverse proxy and try again.' });
    return;
  }
  try {
    res.redirect(spotifyLoginUrl(redirectUri));
  } catch (err) {
    backToApp(res, { spotify: 'error', message: (err as Error).message });
  }
});

app.get('/api/spotify/callback', async (req, res) => {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  if (error || !code || !state) {
    backToApp(res, { spotify: 'error', message: error === 'access_denied' ? 'Spotify sign-in was cancelled.' : `Spotify sign-in failed (${error ?? 'no code'}).` });
    return;
  }
  try {
    const user = await spotifyHandleCallback(code, state);
    backToApp(res, { spotify: 'linked', user });
  } catch (err) {
    console.warn('[spotify]', (err as Error).message);
    backToApp(res, { spotify: 'error', message: (err as Error).message });
  }
});

app.get('/api/spotify/logout', (req, res) => {
  const user = typeof req.query.user === 'string' && req.query.user ? req.query.user : undefined;
  spotifyUnlink(user);
  backToApp(res, { spotify: 'unlinked', user: user ?? '' });
});

/** Errors reported by the app in the browser (so they appear in `docker logs`). */
let clientLogs = 0;
setInterval(() => (clientLogs = 0), 60_000);
app.post('/api/client-log', express.json({ limit: '16kb', type: () => true }), (req, res) => {
  if (++clientLogs <= 30) {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\r\n]+/g, ' | ').slice(0, n);
    const stack = b.stack ? `\n      ${clip(b.stack, 1200)}` : '';
    console.warn(`[app] ${clip(b.message, 300)} | ${clip(b.ua, 120)}${stack}`);
  }
  res.status(204).end();
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ------------------------------------------------------------------ static PWA

if (existsSync(PUBLIC_DIR)) {
  app.use(
    express.static(PUBLIC_DIR, {
      setHeaders(res, path) {
        // Never cache the service worker / entry point, so updates roll out promptly.
        if (path.endsWith('sw.js') || path.endsWith('index.html') || path.endsWith('.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (path.includes(`${join('assets', '')}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
  app.get(/^\/(?!api\/|ws$).*/, (_req, res) => res.sendFile(join(PUBLIC_DIR, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : err instanceof UserError ? 400 : 502;
  const message = err instanceof Error ? err.message : String(err);
  if (status >= 500) console.warn('[api]', message);
  res.status(status).json({ error: message });
});

// ------------------------------------------------------------------ websocket push

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const send = (ws: WebSocket, msg: unknown) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

wss.on('connection', (ws) => {
  send(ws, { type: 'state', data: sonos.snapshot() });
  ws.on('error', () => undefined);
  // App-level heartbeat (browsers can't see protocol-level pings).
  ws.on('message', (data) => {
    if (data.toString() === 'ping') send(ws, { type: 'pong' });
  });
});

let lastPayload = '';
sonos.on('state', (data) => {
  const payload = JSON.stringify({ type: 'state', data });
  if (payload === lastPayload) return;
  lastPayload = payload;
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.send(payload);
});

// Keep connections alive through reverse proxies (which often drop idle websockets after 60s).
setInterval(() => {
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.ping();
}, 25_000);

server.listen(PORT, () => {
  console.log(`[bomob] listening on http://0.0.0.0:${PORT}`);
  void sonos.start();
});

const shutdown = () => {
  sonos.stop();
  server.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
