/**
 * Access to Sonos music services (Sonos Radio, Triple M, myTuner, …) through the Sonos Music API
 * (SMAPI) – the same interface the speakers and the Sonos app use.
 *
 * Services with Auth "DeviceLink"/"AppLink" need a one-time link: we ask the service for a link code,
 * the user approves it on the service's web page, and we receive our own token. Tokens are stored in
 * DATA_DIR (never written to the speakers).
 *
 * We use our own small SOAP client rather than the library's: it reports every fault format in full
 * (the library crashes on faults without a <faultstring>), escapes values, and only sends a login
 * token once we actually have one.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { SonosDevice } from '@svrooij/sonos';
import { UserError } from './errors.js';
import { xmlEscape } from './soap.js';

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

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: { enabled: true, maxExpandedLength: 50_000_000, maxTotalExpansions: 10_000_000 },
  htmlEntities: true,
  isArray: (name) => name === 'mediaCollection' || name === 'mediaMetadata',
});

/** A SOAP fault from a music service, with its full content kept for diagnostics. */
export class SmapiFault extends Error {
  constructor(public readonly service: string, public readonly action: string, public readonly code: string, public readonly raw: unknown) {
    super(code);
  }
}

function faultCode(fault: Record<string, unknown>): string {
  const text = (v: unknown): string | undefined => {
    if (v == null) return undefined;
    if (typeof v === 'string') return v.trim() || undefined;
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return text(o['#text']) ?? text(o.Text) ?? text(o.Value);
    }
    return String(v);
  };
  // SOAP 1.1: faultstring/faultcode; SOAP 1.2: Reason/Text, Code/Value.
  return text(fault.faultstring) ?? text(fault.Reason) ?? text(fault.faultcode) ?? text(fault.Code) ?? JSON.stringify(fault).slice(0, 300);
}

/** Human readable description of any error from this module. */
export function describeError(err: unknown): string {
  if (err instanceof SmapiFault) {
    const raw = err.raw as Record<string, unknown> | undefined;
    const detail = raw?.detail ? ` (${JSON.stringify(raw.detail).slice(0, 300)})` : '';
    return `${err.code}${detail}`;
  }
  return (err as Error)?.message ?? String(err);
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

  /** Call a Sonos Music API action on a service. */
  private async call(id: number, action: string, body: Record<string, string | number | boolean> = {}, retried = false): Promise<Record<string, unknown>> {
    const ctx = await this.context();
    const svc = await this.service(id);
    const cred = saved[id];
    const loginToken =
      cred && (svc.auth === 'DeviceLink' || svc.auth === 'AppLink')
        ? `<s:loginToken><s:token>${xmlEscape(cred.token)}</s:token><s:key>${xmlEscape(cred.key)}</s:key><s:householdId>${xmlEscape(ctx.householdId)}</s:householdId></s:loginToken>`
        : '';
    const args = Object.entries(body)
      .map(([k, v]) => `<s:${k}>${xmlEscape(typeof v === 'boolean' ? (v ? '1' : '0') : String(v))}</s:${k}>`)
      .join('');
    const envelope =
      '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:s="http://www.sonos.com/Services/1.1">' +
      '<soap:Header>' +
      `<s:context><s:timeZone>${tzOffset()}</s:timeZone></s:context>` +
      `<s:credentials><s:deviceId>${xmlEscape(ctx.deviceId ?? '')}</s:deviceId><s:deviceProvider>Sonos</s:deviceProvider>${loginToken}</s:credentials>` +
      '</soap:Header>' +
      `<soap:Body><s:${action}>${args}</s:${action}></soap:Body></soap:Envelope>`;

    const res = await fetch(svc.url, {
      method: 'POST',
      headers: {
        SOAPAction: `"http://www.sonos.com/Services/1.1#${action}"`,
        'Content-Type': 'text/xml; charset=utf-8',
        'Accept-Language': 'en-US',
        'User-Agent': 'Linux UPnP/1.0 Sonos/80.1-55240 (BOMOB)',
      },
      body: envelope,
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text();
    let doc: Record<string, unknown> | undefined;
    try {
      doc = parser.parse(text);
    } catch {
      doc = undefined;
    }
    const bodyNode = ((doc?.Envelope as Record<string, unknown> | undefined)?.Body ?? undefined) as Record<string, unknown> | undefined;
    if (!bodyNode) {
      console.warn(`[services] ${svc.name} ${action}: unexpected reply (HTTP ${res.status}): ${text.slice(0, 600)}`);
      throw new SmapiFault(svc.name, action, `Unexpected reply from ${svc.name} (HTTP ${res.status})`, { body: text.slice(0, 600) });
    }
    const fault = bodyNode.Fault as Record<string, unknown> | undefined;
    if (fault) {
      const code = faultCode(fault);
      // Some services rotate tokens: they reply with the new one and expect a retry.
      const refresh = (fault.detail as Record<string, Record<string, string>> | undefined)?.refreshAuthTokenResult;
      if (!retried && /tokenRefreshRequired/i.test(code) && refresh?.authToken) {
        saved[id] = { ...(saved[id] ?? { linkedAt: new Date().toISOString() }), token: refresh.authToken, key: refresh.privateKey ?? saved[id]?.key ?? '' };
        persist();
        return this.call(id, action, body, true);
      }
      console.warn(`[services] ${svc.name} ${action} fault: ${JSON.stringify(fault).slice(0, 800)}`);
      throw new SmapiFault(svc.name, action, code, fault);
    }
    const resp = (bodyNode[`${action}Response`] ?? {}) as Record<string, unknown>;
    return ((resp[`${action}Result`] ?? resp) as Record<string, unknown>) ?? {};
  }

  /** Step 1 of linking: ask the service for a link code and the web address where the user approves it. */
  async startLink(id: number): Promise<{ service: string; regUrl: string; linkCode: string; showLinkCode: boolean }> {
    const svc = await this.service(id);
    if (svc.auth !== 'DeviceLink' && svc.auth !== 'AppLink') {
      throw new UserError(`${svc.name} doesn't need linking (sign-in type: ${svc.auth})`);
    }
    const ctx = await this.context();
    // Services don't always implement the method matching their advertised sign-in type,
    // so try the advertised one first and the other as a fall-back.
    const viaAppLink = async () => {
      const res = await this.call(id, 'getAppLink', { householdId: ctx.householdId });
      const dl = (res.authorizeAccount as Record<string, unknown> | undefined)?.deviceLink as Record<string, unknown> | undefined;
      if (!dl) throw new Error(`getAppLink returned no device link: ${JSON.stringify(res).slice(0, 300)}`);
      return dl;
    };
    const viaDeviceLink = () => this.call(id, 'getDeviceLinkCode', { householdId: ctx.householdId });
    const attempts = svc.auth === 'AppLink' ? [['getAppLink', viaAppLink], ['getDeviceLinkCode', viaDeviceLink]] as const : [['getDeviceLinkCode', viaDeviceLink], ['getAppLink', viaAppLink]] as const;
    let link: Record<string, unknown> | undefined;
    const failures: string[] = [];
    for (const [name, attempt] of attempts) {
      try {
        link = await attempt();
        break;
      } catch (err) {
        failures.push(`${name}: ${describeError(err)}`);
      }
    }
    if (!link) throw new UserError(`${svc.name} refused to start linking. ${failures.join(' | ')}`);
    const regUrl = String(link?.regUrl ?? '');
    const linkCode = String(link?.linkCode ?? '');
    if (!regUrl || !linkCode) throw new UserError(`${svc.name} didn't return a link: ${JSON.stringify(link ?? null).slice(0, 300)}`);
    const linkDeviceId = link?.linkDeviceId ? String(link.linkDeviceId) : undefined;
    this.pending.set(id, { linkCode, linkDeviceId, regUrl, at: Date.now() });
    return { service: svc.name, regUrl, linkCode, showLinkCode: String(link?.showLinkCode) === 'true' };
  }

  /** Step 2 of linking: after the user approved, exchange the link code for our own token. */
  async finishLink(id: number): Promise<{ service: string; nickname?: string }> {
    const svc = await this.service(id);
    const p = this.pending.get(id);
    if (!p) throw new UserError('No link in progress. Start again.');
    const ctx = await this.context();
    let res: Record<string, unknown>;
    try {
      res = await this.call(id, 'getDeviceAuthToken', { householdId: ctx.householdId, linkCode: p.linkCode, linkDeviceId: p.linkDeviceId ?? ctx.deviceId });
    } catch (err) {
      const msg = describeError(err);
      if (/NOT_LINKED_RETRY/i.test(msg)) throw new UserError(`${svc.name} hasn't seen the approval yet. Finish approving on the web page, then try again.`);
      throw new UserError(`${svc.name} refused the link: ${msg}`);
    }
    const token = res.authToken ? String(res.authToken) : '';
    if (!token) throw new UserError(`${svc.name} didn't return a token: ${JSON.stringify(res).slice(0, 300)}`);
    const nickname = (res.userInfo as Record<string, string> | undefined)?.nickname;
    saved[id] = { token, key: String(res.privateKey ?? ''), linkedAt: new Date().toISOString(), nickname };
    persist();
    this.pending.delete(id);
    console.log(`[services] linked ${svc.name}`);
    return { service: svc.name, nickname };
  }

  /** The actual stream address of an item (used as a fall-back when Sonos won't play the service URI). */
  async mediaUri(id: number, itemId: string): Promise<string> {
    const res = (await this.call(id, 'getMediaURI', { id: itemId })) as unknown;
    const uri = typeof res === 'string' ? res : String((res as Record<string, unknown>)?.['#text'] ?? '');
    if (!/^https?:\/\//i.test(uri)) throw new UserError(`The service didn't give a playable address (${JSON.stringify(res).slice(0, 200)})`);
    return uri;
  }

  unlink(id: number): void {
    delete saved[id];
    persist();
  }

  /** Open a menu (container) of a service. `item` is 'root' for the top level. */
  async menu(id: number, item = 'root', index = 0, count = 50) {
    try {
      const res = await this.call(id, 'getMetadata', { id: item, index, count });
      // Tag each entry: collections can be opened; metadata entries are playable leaves (streams, tracks…).
      const entries: Record<string, unknown>[] = [
        ...((res.mediaCollection as Record<string, unknown>[]) ?? []).map((e) => ({ ...e, _collection: true })),
        ...((res.mediaMetadata as Record<string, unknown>[]) ?? []).map((e) => ({ ...e, _collection: false })),
      ];
      return { total: Number(res.total ?? entries.length), index: Number(res.index ?? index), entries };
    } catch (err) {
      throw new UserError(describeError(err));
    }
  }
}
