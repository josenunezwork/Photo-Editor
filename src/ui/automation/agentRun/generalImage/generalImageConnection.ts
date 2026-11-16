import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

/** `interrupted` = a live transport failed (polling confirms recovery); `capacity` = the engine refused a new pairing. */
export type EngineConnection = Readonly<{ phase: 'checking' | 'absent' | 'found' | 'connected' | 'interrupted' | 'capacity'; worker: GeneralImageWorkerStatus | null; working?: boolean }>;
let current: EngineConnection = { phase: 'checking', worker: null };
let challenge: string | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (value: EngineConnection) => { current = { ...value, working: value.working ?? current.working }; for (const listener of listeners) listener(); };
const request = (origin: string, path: string, body?: object) => fetch(`${origin}/v1/${path}`, {
  method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
  credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2500),
});
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

async function probe(): Promise<void> {
  // The worker transport cannot run in offline-only builds; keep its protocols behind that boundary.
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return;
  try {
    const { createGeneralImageWorkerClient, GENERAL_IMAGE_WORKER_ORIGIN } = await import('@/lib/automation/generalImage/client');
    const setup = generalImageSessionSetup.get();
    const offered = generalImageSessionSetup.getOffer();
    const address = setup?.pairingAddress ?? (offered ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offered}` : null);
    if (address) {
      try {
        const worker = await createGeneralImageWorkerClient(address).status(AbortSignal.timeout(2500));
        publish({ phase: 'connected', worker }); return;
      } catch { generalImageSessionSetup.clear(); }
    }
    const response = await request(GENERAL_IMAGE_WORKER_ORIGIN, 'discover');
    const value = await response.json() as { version?: unknown; challenge?: unknown };
    if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.challenge)) throw Error();
    challenge = value.challenge;
    publish({ phase: 'found', worker: null });
  } catch { challenge = null; publish({ phase: 'absent', worker: null }); }
}

export const generalImageConnection = {
  get: () => current,
  transportFailed() { publish({ phase: 'interrupted', worker: null, working: false }); },
  paired(worker: GeneralImageWorkerStatus) { publish({ phase: 'connected', worker }); },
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
    if (current.phase === 'connected' || !challenge) return;
    try {
      const { GENERAL_IMAGE_WORKER_ORIGIN } = await import('@/lib/automation/generalImage/client');
      const response = await request(GENERAL_IMAGE_WORKER_ORIGIN, 'connect', { challenge });
      const value = await response.json() as { version?: unknown; token?: unknown; code?: unknown };
      if ((response.status === 409 && value.code === 'pairing-capacity') || response.status === 403) { publish({ phase: 'capacity', worker: null }); return; }
      if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.token)) throw Error();
      generalImageSessionSetup.offer(value.token);
      await this.discover();
    } catch { publish({ phase: 'absent', worker: null }); }
  },
};
