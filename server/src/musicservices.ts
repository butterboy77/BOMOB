/**
 * Access to Sonos music services (Sonos Radio, Triple M, myTuner, …) through the Sonos Music API
 * (SMAPI) – the same interface the speakers and the Sonos app use.
 *
 * Services with Auth "DeviceLink"/"AppLink" need a one-time link: we ask the service for a link code,
 * the user approves it on the service's web page, and we receive our own token. Tokens are stored in
 * DATA_DIR (never written to the speakers).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SmapiClient, SonosDevice } from '@svrooij/sonos';
import { UserError } from './errors.js';

const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const FILE = join(DATA_DIR, 'music-services.json');

type Auth = 'Anonymous' | 'AppLink' | 'DeviceLink' | 'UserId';
interface ServiceInfo {
  id: number;
  name: string;
  auth: Auth;
  url: string;
}
interface Saved {
  token: string;
  key: string;
  linkedAt: string;
  nickname?: string;
}

let saved: Record<string, Saved> = {};
try {
  saved = JSON.parse(readFileSync(FILE, 'utf8'));
} catch {
  saved = {};
}
function persist(): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(`${FILE}.tmp`, JSON.stringify(saved, null, 2), { mode: 0o600 });
    renameSync(`${FILE}.tmp`, FILE);
  } catch (err) {
    console.error('[services] could not save credentials:', (err as Error).message);
  }
}

/** Turn an SMAPI SOAP fault into something readable. */
export function describeError(err: unknown): string {
  const e = err as { message?: string; Fault?: Record<string, unknown> };
  if (e?.Fault) {
    const fs = e.Fault.faultstring as unknown;
    const text = typeof fs === 'object' && fs ? (fs as Record<string, unknown>)['#text'] : fs;
    const detail = e.Fault.detail ? ` (${JSON.stringify(e.Fault.detail).slice(0, 300)})` : '';
    return `${String(text ?? 'Service error')}${detail}`;
  }
  return e?.message ?? String(err);
}

function tzOffset(): string {
  const m = -new Date().getTimezoneOffset();
  const sign = m >= 0 ? '+' : '-';
  const abs = Math.abs(m);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

export class MusicServices {
  private ctx?: { at: number; deviceId: string; householdId: string; services: ServiceInfo[] };
  private pending = new Map<number, { linkCode: string; linkDeviceId?: string; regUrl: string; at: number }>();

  constructor(private readonly host: () => string) {}

  private async context() {
    if (this.ctx && Date.now() - this.ctx.at < 30 * 60_000) return this.ctx;
    const dev = new SonosDevice(this.host(), 1400);
    const [serial, hh, list] = await Promise.all([
      dev.SystemPropertiesService.GetString({ VariableName: 'R_TrialZPSerial' }),
      dev.DevicePropertiesService.GetHouseholdID(),
      dev.MusicServicesService.ListAndParseAvailableServices(),
    ]);
    this.ctx = {
      at: Date.now(),
      deviceId: serial.StringValue,
      householdId: hh.CurrentHouseholdID,
      services: list.map((s) => ({ id: s.Id, name: s.Name, auth: s.Policy?.Auth as Auth, url: s.SecureUri || s.Uri })),
    };
    return this.ctx;
  }

  async list(): Promise<ServiceInfo[]> {
    return (await this.context()).services;
  }

  async service(id: number): Promise<ServiceInfo> {
    const s = (await this.context()).services.find((x) => x.id === id);
    if (!s) throw new UserError(`Your speakers don't offer a music service with id ${id}`);
    return s;
  }

  isLinked(id: number): boolean {
    return !!saved[id];
  }

  private async client(id: number): Promise<SmapiClient> {
    const ctx = await this.context();
    const svc = await this.service(id);
    return new SmapiClient({
      name: svc.name,
      url: svc.url,
      serviceId: svc.id,
      auth: svc.auth,
      deviceId: ctx.deviceId,
      householdId: ctx.householdId,
      timezone: tzOffset(),
      authToken: saved[id]?.token,
      key: saved[id]?.key,
      // The service may hand out refreshed tokens; keep them (in our data folder, not on the speakers).
      saveNewAccount: async (serviceId, key, token) => {
        saved[serviceId] = { ...(saved[serviceId] ?? { linkedAt: new Date().toISOString() }), key, token };
        persist();
      },
    });
  }

  /** Step 1 of linking: ask the service for a link code and the web address where the user approves it. */
  async startLink(id: number): Promise<{ service: string; regUrl: string; linkCode: string; showLinkCode: boolean }> {
    const svc = await this.service(id);
    if (svc.auth !== 'DeviceLink' && svc.auth !== 'AppLink') {
      throw new UserError(`${svc.name} doesn't need linking (sign-in type: ${svc.auth})`);
    }
    const client = await this.client(id);
    let link: { regUrl: string; linkCode: string; showLinkCode: boolean | string; linkDeviceId?: string } | undefined;
    try {
      if (svc.auth === 'AppLink') {
        const res = (await client.GetAppLink()) as { authorizeAccount?: { deviceLink?: typeof link } };
        link = res.authorizeAccount?.deviceLink;
      } else {
        link = (await client.GetDeviceLinkCode()) as typeof link;
      }
    } catch (err) {
      throw new UserError(`${svc.name} refused to start linking: ${describeError(err)}`);
    }
    if (!link?.regUrl || !link.linkCode) throw new UserError(`${svc.name} didn't return a link: ${JSON.stringify(link ?? null).slice(0, 300)}`);
    this.pending.set(id, { linkCode: link.linkCode, linkDeviceId: link.linkDeviceId, regUrl: link.regUrl, at: Date.now() });
    return { service: svc.name, regUrl: link.regUrl, linkCode: link.linkCode, showLinkCode: link.showLinkCode === true || link.showLinkCode === 'true' };
  }

  /** Step 2 of linking: after the user approved, exchange the link code for our own token. */
  async finishLink(id: number): Promise<{ service: string; nickname?: string }> {
    const svc = await this.service(id);
    const p = this.pending.get(id);
    if (!p) throw new UserError('No link in progress. Start again.');
    const ctx = await this.context();
    const client = await this.client(id);
    let res: { authToken?: string; privateKey?: string; userInfo?: { nickname?: string } };
    try {
      // Call directly (rather than GetDeviceAuthToken) so we can pass the service's own linkDeviceId,
      // and so the library doesn't write the token into the speakers' settings.
      res = await (client as unknown as { SoapRequestWithBody: (a: string, b: object) => Promise<typeof res> }).SoapRequestWithBody(
        'getDeviceAuthToken',
        { householdId: ctx.householdId, linkCode: p.linkCode, linkDeviceId: p.linkDeviceId ?? ctx.deviceId },
      );
    } catch (err) {
      const msg = describeError(err);
      if (/NOT_LINKED_RETRY|retry/i.test(msg)) throw new UserError(`${svc.name} hasn't seen the approval yet. Finish approving on the web page, then try again.`);
      throw new UserError(`${svc.name} refused the link: ${msg}`);
    }
    if (!res?.authToken) throw new UserError(`${svc.name} didn't return a token: ${JSON.stringify(res ?? null).slice(0, 300)}`);
    saved[id] = { token: res.authToken, key: res.privateKey ?? '', linkedAt: new Date().toISOString(), nickname: res.userInfo?.nickname };
    persist();
    this.pending.delete(id);
    console.log(`[services] linked ${svc.name}`);
    return { service: svc.name, nickname: res.userInfo?.nickname };
  }

  unlink(id: number): void {
    delete saved[id];
    persist();
  }

  /** Open a menu (container) of a service. `item` is 'root' for the top level. */
  async menu(id: number, item = 'root', index = 0, count = 50) {
    const client = await this.client(id);
    try {
      const res = await Promise.race([
        client.GetMetadata({ id: item, index, count, recursive: false }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out after 10s')), 10_000)),
      ]);
      const entries = [...(res?.mediaCollection ?? []), ...(res?.mediaMetadata ?? [])] as unknown as Record<string, unknown>[];
      return { total: Number(res?.total ?? entries.length), index: Number(res?.index ?? index), entries };
    } catch (err) {
      throw new UserError(describeError(err));
    }
  }
}
