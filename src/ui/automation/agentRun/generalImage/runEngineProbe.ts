import { parseGeneralImagePairing } from '@/lib/automation/generalImage/discovery';
import { createGeneralImageStatusRequest } from '@/lib/automation/generalImage/statusRequest';
import { readGeneralImageWorkerStatus } from '@/lib/automation/generalImage/statusDiscovery';
import { GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { runEngineHandshakeProbe } from './runEngineHandshakeProbe';

/** `restart-hold` asks the engine to stay idle for a restart, with the link this tab already holds. */
export type EngineProbeInput = Readonly<{ kind: 'restart-hold'; token: string }> | Readonly<{ kind: 'discover' }> | Readonly<{ kind: 'connect'; challenge: string }> | Readonly<{ kind: 'status'; address: string }>;
export type EngineProbeResult = Readonly<{ kind: 'status'; worker: GeneralImageWorkerStatus }> | Readonly<{ kind: 'response'; ok: boolean; status: number; value: unknown }> | Readonly<{ kind: 'timeout' }> | Readonly<{ kind: 'wrong-version' }> | null;

/** The probe has only connection authority; it never sends a photo or a model request. */
export async function runEngineProbe(input: EngineProbeInput): Promise<EngineProbeResult> {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return null;
  if (input.kind !== 'status') return runEngineHandshakeProbe(input);
  const signal = AbortSignal.timeout(5000);
  try {
    const pairing = parseGeneralImagePairing(input.address);
    if (!pairing) return null;
    return { kind: 'status', worker: await readGeneralImageWorkerStatus(createGeneralImageStatusRequest(pairing, signal), signal) };
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError'))) {
      return { kind: 'timeout' };
    }
    if (error instanceof GeneralImageWorkerUpdateRequiredError) return { kind: 'wrong-version' };
    return null;
  }
}
