import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { GENERAL_IMAGE_DISCOVERY_MAX_BYTES, parseGeneralImageDiscovery } from '@/lib/automation/generalImage/discovery';
import type { EngineProbeInput, EngineProbeResult } from './runEngineProbe';

/** Handshakes stay separate from paired capability negotiation so an absent engine costs only this small worker. */
export async function runEngineHandshakeProbe(input: Exclude<EngineProbeInput, { kind: 'status' }>): Promise<EngineProbeResult> {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return null;
  try {
    const signal = AbortSignal.timeout(2500);
    if (input.kind === 'restart-hold') {
      const held = await fetch(`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/restart-hold`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.token}` }, body: '{}',
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
      });
      await held.body?.cancel();
      return { kind: 'response', ok: held.ok, status: held.status, value: null };
    }
    const body = input.kind === 'connect' ? JSON.stringify({ challenge: input.challenge }) : undefined;
    const response = await fetch(`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/${input.kind}`, {
      method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body,
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    });
    if (input.kind === 'discover' && response.status === 403) {
      await response.body?.cancel();
      return { kind: 'response', ok: false, status: 403, value: null };
    }
    const length = response.headers.get('Content-Length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > GENERAL_IMAGE_DISCOVERY_MAX_BYTES)) {
      await response.body?.cancel(); return null;
    }
    const reader = response.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '', size = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > GENERAL_IMAGE_DISCOVERY_MAX_BYTES) return null;
        text += decoder.decode(part.value, { stream: true });
      }
      text += decoder.decode();
      signal.throwIfAborted();
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const value: unknown = input.kind === 'discover' ? parseGeneralImageDiscovery(text) : JSON.parse(text);
    if (value === null) return null;
    return { kind: 'response', ok: response.ok, status: response.status, value };
  } catch { return null; }
}
