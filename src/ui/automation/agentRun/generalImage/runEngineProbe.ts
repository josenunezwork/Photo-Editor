import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/workerOrigin';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export type EngineProbeInput = Readonly<{ kind: 'discover' }> | Readonly<{ kind: 'connect'; challenge: string }> | Readonly<{ kind: 'status'; address: string }>;
export type EngineProbeResult = Readonly<{ kind: 'status'; worker: GeneralImageWorkerStatus }> | Readonly<{ kind: 'response'; ok: boolean; status: number; value: unknown }> | null;

/** The probe has only connection authority; it never sends a photo or a model request. */
export async function runEngineProbe(input: EngineProbeInput): Promise<EngineProbeResult> {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return null;
  try {
    const signal = AbortSignal.timeout(2500);
    if (input.kind === 'status') {
      const { createGeneralImageWorkerClient } = await import('@/lib/automation/generalImage/client');
      return { kind: 'status', worker: await createGeneralImageWorkerClient(input.address).status(signal) };
    }
    const body = input.kind === 'connect' ? JSON.stringify({ challenge: input.challenge }) : undefined;
    const response = await fetch(`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/${input.kind}`, {
      method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body,
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    });
    return { kind: 'response', ok: response.ok, status: response.status, value: await response.json() as unknown };
  } catch { return null; }
}

