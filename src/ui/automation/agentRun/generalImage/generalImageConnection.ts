import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { EngineProbeInput, EngineProbeResult } from './runEngineProbe';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

/** `interrupted` = a live transport failed (polling confirms recovery); `capacity` = the engine refused a new pairing. */
export type EngineConnection = Readonly<{ phase: 'checking' | 'absent' | 'origin-refused' | 'found' | 'connected' | 'interrupted' | 'capacity'; worker: GeneralImageWorkerStatus | null; working?: boolean; needsReconnect?: boolean }>;
let current: EngineConnection = { phase: 'checking', worker: null };
let challenge: string | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (value: EngineConnection) => {
  current = { ...value, working: value.working ?? current.working, needsReconnect: value.needsReconnect ?? current.needsReconnect };
  for (const listener of listeners) listener();
};
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function generalImageSessionAddress(): string | null {
  const offer = generalImageSessionSetup.getOffer();
  return generalImageSessionSetup.get()?.pairingAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
}

// The build flag must guard the import itself: Vite emits workers before Rollup removes unused code.
const probeEngineConnection = (input: EngineProbeInput): Promise<EngineProbeResult> => __AGENTIC_PROVIDERS__
  ? import('./generalImageConnectionProbe').then(module => module.probeEngineConnection(input))
  : Promise.resolve(null);

async function probe(): Promise<void> {
  // The worker transport cannot run in offline-only builds; keep its protocols behind that boundary.
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return;
  let lostPairing = false;
  try {
    const setup = generalImageSessionSetup.get();
    const address = generalImageSessionAddress();
    if (address) {
      try {
        const result = await probeEngineConnection({ kind: 'status', address });
        if (generalImageSessionAddress() !== address) return probe();
        if (result?.kind !== 'status') throw Error();
        publish({ phase: 'connected', worker: result.worker }); return;
      } catch {
        if (generalImageSessionAddress() !== address) return probe();
        lostPairing = setup !== null || current.phase === 'connected';
        generalImageSessionSetup.clear();
      }
    }
    const response = await probeEngineConnection({ kind: 'discover' });
    if (response?.kind !== 'response') throw Error();
    if (response.status === 403) { challenge = null; publish({ phase: 'origin-refused', worker: null, needsReconnect: lostPairing || undefined }); return; }
    const value = response.value as { version?: unknown; challenge?: unknown };
    if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.challenge)) throw Error();
    challenge = value.challenge;
    publish({ phase: 'found', worker: null, needsReconnect: lostPairing || undefined });
  } catch { challenge = null; publish({ phase: 'absent', worker: null, needsReconnect: lostPairing || undefined }); }
}

export const generalImageConnection = {
  get: () => current,
  transportFailed() {
    const lostPairing = current.phase === 'connected' || generalImageSessionSetup.get() !== null;
    publish({ phase: 'interrupted', worker: null, working: false, needsReconnect: lostPairing || undefined });
  },
  paired(worker: GeneralImageWorkerStatus) { publish({ phase: 'connected', worker, needsReconnect: false }); },
  disconnect() {
    generalImageSessionSetup.clear();
    publish({ phase: 'checking', worker: null, needsReconnect: false });
    return this.discover();
  },
  reconnect(): Promise<void> {
    // An offer permits status checks and pairing, while remembered choices also admit local photo warmup.
    generalImageSessionSetup.offerForReview();
    return this.connect();
  },
  setWorking(working: boolean) { if (current.working !== working) publish({ ...current, working }); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  discover(): Promise<void> {
    if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return Promise.resolve();
    if (!pending) pending = probe().finally(() => { pending = null; });
    return pending;
  },
  /** Only an explicit connection action calls this; discovery never acquires a credential. */
  async connect(): Promise<void> {
    if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return;
    await this.discover();
    if (current.phase === 'connected') {
      if (current.needsReconnect) publish({ ...current, needsReconnect: false });
      return;
    }
    if (!challenge) return;
    try {
      const response = await probeEngineConnection({ kind: 'connect', challenge });
      if (response?.kind !== 'response') throw Error();
      const value = response.value as { version?: unknown; token?: unknown; code?: unknown };
      if ((response.status === 409 && value.code === 'pairing-capacity') || response.status === 403) { publish({ phase: 'capacity', worker: null }); return; }
      if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.token)) throw Error();
      generalImageSessionSetup.offer(value.token);
      await this.discover();
      const checked = this.get();
      if (checked.phase === 'connected' && checked.needsReconnect) publish({ ...checked, needsReconnect: false });
    } catch { publish({ phase: 'absent', worker: null }); }
  },
};
