import {
  SAM2_MAX_WIRE_BYTES,
  parseSam2Response,
  parseSam2Status,
  type Sam2Request,
  type Sam2Response,
  type Sam2Status,
} from '@/lib/segmentation/sam2Protocol';

const ORIGIN = 'http://127.0.0.1:48732';

export interface Sam2Client {
  status(signal: AbortSignal): Promise<Sam2Status>;
  segment(request: Sam2Request, signal: AbortSignal): Promise<Sam2Response>;
}

function pairing(value: string): Readonly<{ origin: string; token: string }> | null {
  try {
    const url = new URL(value.trim());
    return url.origin === ORIGIN && url.pathname === '/' && !url.search && !url.username && !url.password && /^#[a-f0-9]{64}$/.test(url.hash)
      ? { origin: url.origin, token: url.hash.slice(1) }
      : null;
  } catch { return null; }
}

/** The pairing is held only by this dialog instance and never persisted with a project. */
export function createSam2Client(pairingUri: string): Sam2Client {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) throw new Error('SAM 2.1 requires the agentic build.');
  const parsedPairing = pairing(pairingUri);
  if (!parsedPairing) throw new Error('Enter the pairing address printed by the local image worker.');
  const admitted = parsedPairing;
  async function request(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const payload = body === null ? null : JSON.stringify(body);
    if (payload && new TextEncoder().encode(payload).length > SAM2_MAX_WIRE_BYTES) throw new Error('The SAM request exceeds the local worker limit.');
    const response = await fetch(`${admitted.origin}/v1/sam/${path}`, {
      method: payload === null ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${admitted.token}`, ...(payload === null ? {} : { 'Content-Type': 'application/json' }) },
      body: payload, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    });
    const text = await response.text();
    if (new TextEncoder().encode(text).length > SAM2_MAX_WIRE_BYTES || !response.ok) throw new Error('The local SAM worker refused the request.');
    return JSON.parse(text) as unknown;
  }
  return {
    async status(signal) { const value = parseSam2Status(await request('status', null, signal)); if (!value) throw new Error('The local SAM worker returned invalid status.'); return value; },
    async segment(input, signal) {
      const value = parseSam2Response(await request('segment', input, signal));
      if (!value || value.requestId !== input.requestId || value.sourceSha256 !== input.source.sha256 || value.width !== input.source.width || value.height !== input.source.height) throw new Error('The local SAM worker returned an invalid mask.');
      return value;
    },
  };
}
