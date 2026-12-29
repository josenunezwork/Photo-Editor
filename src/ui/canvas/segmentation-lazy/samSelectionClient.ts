import {
  SAM_SELECTION_MAX_WIRE_BYTES,
  parseSamSelectionResponse,
  parseSamSelectionStatus,
  type SamSelectionRequest,
  type SamSelectionResponse,
  type SamSelectionStatus,
} from '@/lib/segmentation/samSelectionProtocol';

import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';

export interface SamSelectionClient {
  status(signal: AbortSignal): Promise<SamSelectionStatus>;
  segment(request: SamSelectionRequest, signal: AbortSignal): Promise<SamSelectionResponse>;
  segmentSubject(request: MethodSamRequest, signal: AbortSignal): Promise<MethodSamResponse>;
}

function pairing(value: string): Readonly<{ origin: string; token: string }> | null {
  try {
    const url = new URL(value.trim());
    return url.origin === GENERAL_IMAGE_WORKER_ORIGIN && url.pathname === '/' && !url.search && !url.username && !url.password && /^#[a-f0-9]{64}$/.test(url.hash)
      ? { origin: url.origin, token: url.hash.slice(1) }
      : null;
  } catch { return null; }
}

/**
 * The engine passes on all its SAM runner says: which encoder it used, and what its text detections make together. The check of
 * a saved look's reply admits no field it does not know and is pinned to every saved look, so these are taken off here. Left on,
 * the answer is refused and the photo is judged as if SAM were missing.
 */
function withoutRunnerFields(reply: unknown): unknown {
  if (typeof reply !== 'object' || reply === null) return reply;
  const { encoder: _encoder, acceptedUnion: _union, acceptedBoxes: _boxes, ...answer } = reply as Record<string, unknown>;
  return answer;
}

/** The pairing is held only by this dialog instance and never persisted with a project. */
export function createSamSelectionClient(pairingUri: string): SamSelectionClient {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) throw new Error('SAM 3.1 requires the agentic build.');
  const parsedPairing = pairing(pairingUri);
  if (!parsedPairing) throw new Error('Enter the pairing address printed by the local image worker.');
  const admitted = parsedPairing;
  async function request(path: 'status' | 'segment' | 'subject', body: unknown, limit: number, signal: AbortSignal): Promise<unknown> {
    const payload = body === null ? null : JSON.stringify(body);
    if (payload && new TextEncoder().encode(payload).length > SAM_SELECTION_MAX_WIRE_BYTES) throw new Error('The SAM request exceeds the local worker limit.');
    const response = await fetch(`${admitted.origin}/v1/sam/${path}`, {
      method: payload === null ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${admitted.token}`, ...(payload === null ? {} : { 'Content-Type': 'application/json' }) },
      body: payload, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    });
    const length = response.headers.get('Content-Length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
      await response.body?.cancel();
      throw new Error('The local SAM worker response exceeds the limit.');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('The local SAM worker returned an empty response.');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0; let content = '';
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > limit) throw new Error('The local SAM worker response exceeds the limit.');
        content += decoder.decode(part.value, { stream: true });
      }
      content += decoder.decode();
      if (!response.ok) throw new Error('The local SAM worker refused the request.');
      return JSON.parse(content) as unknown;
    } finally { await reader.cancel().catch(() => undefined); }
  }
  return {
    async status(signal) { const value = parseSamSelectionStatus(await request('status', null, 4096, signal)); if (!value) throw new Error('The local SAM worker returned invalid status.'); return value; },
    async segment(input, signal) {
      const value = parseSamSelectionResponse(await request('segment', input, SAM_SELECTION_MAX_WIRE_BYTES, signal));
      if (!value || value.requestId !== input.requestId || value.sourceSha256 !== input.source.sha256 || value.width !== input.source.width || value.height !== input.source.height) throw new Error('The local SAM worker returned an invalid mask.');
      return value;
    },
    async segmentSubject(input, signal) {
      // Only saved methods use the subject protocol. Ordinary selection can warm without it.
      const { METHOD_SAM_MAX_RESPONSE_BYTES, parseMethodSamResponse } = await import('@/lib/automation/generalImage/methodSamProtocol');
      signal.throwIfAborted();
      const value = parseMethodSamResponse(withoutRunnerFields(await request('subject', input, METHOD_SAM_MAX_RESPONSE_BYTES, signal)), input);
      if (!value) throw new Error('The local SAM worker returned an invalid subject mask.');
      return value;
    },
  };
}
