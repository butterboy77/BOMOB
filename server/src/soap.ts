/**
 * Minimal Sonos UPnP/SOAP client.
 *
 * We talk to the speakers directly (rather than via the library's service wrappers) so that
 * we get the raw DIDL metadata back (year, genre, radio stream text, etc.) and so that we
 * control exactly how metadata is escaped when sending.
 */
import { XMLParser } from 'fast-xml-parser';

type ServiceDef = { path: string; urn: string };

export const Services = {
  AVTransport: { path: '/MediaRenderer/AVTransport/Control', urn: 'urn:schemas-upnp-org:service:AVTransport:1' },
  RenderingControl: { path: '/MediaRenderer/RenderingControl/Control', urn: 'urn:schemas-upnp-org:service:RenderingControl:1' },
  GroupRenderingControl: { path: '/MediaRenderer/GroupRenderingControl/Control', urn: 'urn:schemas-upnp-org:service:GroupRenderingControl:1' },
  ContentDirectory: { path: '/MediaServer/ContentDirectory/Control', urn: 'urn:schemas-upnp-org:service:ContentDirectory:1' },
  ZoneGroupTopology: { path: '/ZoneGroupTopology/Control', urn: 'urn:schemas-upnp-org:service:ZoneGroupTopology:1' },
} satisfies Record<string, ServiceDef>;

export type ServiceName = keyof typeof Services;

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  // Sonos responses embed whole DIDL documents as escaped text, so a browse result can
  // expand to a few MB. Raise the (DoS-protection) limits accordingly; these only come from our speakers.
  processEntities: { enabled: true, maxExpandedLength: 50_000_000, maxTotalExpansions: 10_000_000 },
  htmlEntities: true,
});

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export class SonosSoapError extends Error {
  constructor(message: string, public readonly upnpCode?: number) {
    super(message);
  }
}

export type SoapArgs = Record<string, string | number | boolean>;

/**
 * Call a SOAP action on a speaker. Every argument value is XML-escaped exactly once,
 * so metadata (DIDL-Lite XML) must be passed as a raw, un-escaped string.
 */
export async function soap(
  host: string,
  service: ServiceName,
  action: string,
  args: SoapArgs = {},
  timeoutMs = 6000,
): Promise<Record<string, string>> {
  const svc = Services[service];
  const body = Object.entries(args)
    .map(([k, v]) => {
      const val = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
      return `<${k}>${xmlEscape(val)}</${k}>`;
    })
    .join('');

  const envelope =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${svc.urn}">${body}</u:${action}></s:Body></s:Envelope>`;

  const res = await fetch(`http://${host}:1400${svc.path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPACTION: `"${svc.urn}#${action}"`,
    },
    body: envelope,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  const parsed = parser.parse(text);
  const bodyNode = parsed?.Envelope?.Body ?? {};

  if (!res.ok) {
    const code = Number(bodyNode?.Fault?.detail?.UPnPError?.errorCode);
    throw new SonosSoapError(
      `${service}.${action} failed on ${host} (HTTP ${res.status}${code ? `, UPnP ${code}` : ''})`,
      Number.isFinite(code) ? code : undefined,
    );
  }

  const response = bodyNode[`${action}Response`] ?? {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(response)) out[k] = v == null ? '' : String(v);
  return out;
}
