import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { EngineProbeInput, EngineProbeResult } from './runEngineProbe';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

/**
 * `interrupted` = a live transport failed (polling confirms recovery); `capacity` = the engine refused a new pairing;
 * `wrong-version` = a paired engine answered in an older protocol, so its link or Connect cannot help until it restarts.
 * `seen` = this browser has been connected to an engine before (kept in local storage); absent reads as never.
 */
export type EngineConnection = Readonly<{ phase: 'checking' | 'absent' | 'origin-refused' | 'proof-required' | 'wrong-version' | 'found' | 'connected' | 'interrupted' | 'capacity'; worker: GeneralImageWorkerStatus | null; working?: boolean; needsReconnect?: boolean; seen?: boolean }>;
/** Set on this browser's first `connected`; lets opening Ask check the engine on later visits without an offer. */
export const ENGINE_SEEN_STORAGE_KEY = 'gimpshop.engine.seen.v1';
let askOpenProbed = false;
/** True once this browser has been connected to an engine. Unreadable storage reads as never connected. */
export function engineSeen(): boolean {
  try { return localStorage.getItem(ENGINE_SEEN_STORAGE_KEY) === '1'; } catch { return false; }
}
let current: EngineConnection = { phase: 'checking', worker: null, seen: engineSeen() };
let challenge: string | null = null;
let pairedAddress: string | null = null;
/** The engine last paired here speaks another version. Discovery cannot tell, so this outlives the dropped pairing. */
let wrongVersion = false;
let lastOffer: string | null = generalImageSessionSetup.getOffer();
// A fresh offer supersedes an earlier in-memory pairing (for example, a desktop restart or hash link in the same tab).
generalImageSessionSetup.subscribe(() => {
  const nextOffer = generalImageSessionSetup.getOffer();
  if (nextOffer === lastOffer) return;
  lastOffer = nextOffer;
  if (nextOffer !== null) { pairedAddress = null; challenge = null; wrongVersion = false; }
});
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const publish = (value: EngineConnection) => {
  if (value.phase === 'connected' && !current.seen) { try { localStorage.setItem(ENGINE_SEEN_STORAGE_KEY, '1'); } catch { /* Remembered for this page load only. */ } }
  current = { ...value, working: value.working ?? current.working, needsReconnect: value.needsReconnect ?? current.needsReconnect, seen: value.phase === 'connected' || current.seen === true };
  notify();
};
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function generalImageSessionAddress(): string | null {
  const offer = generalImageSessionSetup.getOffer();
  return generalImageSessionSetup.get()?.pairingAddress ?? pairedAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
}

// The build flag must guard the import itself: Vite emits workers before Rollup removes unused code.
const probeEngineConnection = (input: EngineProbeInput): Promise<EngineProbeResult> => __AGENTIC_PROVIDERS__
  ? import('./generalImageConnectionProbe').then(module => module.probeEngineConnection(input))
  : Promise.resolve(null);

async function probe(): Promise<void> {
  // The worker transport cannot run in offline-only builds; keep its protocols behind that boundary.
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__)) return;
  try {
    const setup = generalImageSessionSetup.get();
    const address = generalImageSessionAddress();
    if (address) {
      try {
        const result = await probeEngineConnection({ kind: 'status', address });
        if (generalImageSessionAddress() !== address) return probe();
        // A slow status reply on loopback means the worker or browser is busy, not absent: keep the live pairing.
        if (result?.kind === 'timeout') {
          if (current.phase === 'connected') return;
          throw Error();
        }
        if (result?.kind === 'wrong-version') wrongVersion = true;
        if (result?.kind !== 'status') throw Error();
        wrongVersion = false;
        publish({ phase: 'connected', worker: result.worker }); return;
      } catch {
        if (generalImageSessionAddress() !== address) return probe();
        pairedAddress = null;
        if (setup || current.phase === 'connected') generalImageConnection.transportFailed();
        generalImageSessionSetup.clear();
      }
    }
    const response = await probeEngineConnection({ kind: 'discover' });
    if (response?.kind !== 'response') throw Error();
    if (response.status === 403) { challenge = null; wrongVersion = false; publish({ phase: 'origin-refused', worker: null }); return; }
    const value = response.value as { version?: unknown; challenge?: unknown; proofRequired?: unknown };
    if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.challenge)) throw Error();
    if (wrongVersion) { challenge = null; publish({ phase: 'wrong-version', worker: null }); return; }
    if (value.proofRequired === true) { challenge = null; publish({ phase: 'proof-required', worker: null }); return; }
    challenge = value.challenge;
    publish({ phase: 'found', worker: null });
  } catch { challenge = null; wrongVersion = false; publish({ phase: 'absent', worker: null }); }
}

export const generalImageConnection = {
  get: () => current,
  /** True while a check runs, whoever started it. Read-only: subscribers hear when one starts and when it settles. */
  probing: () => pending !== null,
  transportFailed() {
    const lostPairing = current.phase === 'connected' || generalImageSessionSetup.get() !== null;
    publish({ phase: 'interrupted', worker: null, working: false, needsReconnect: lostPairing || undefined });
  },
  paired(worker: GeneralImageWorkerStatus, address?: string) {
    if (address) pairedAddress = address;
    publish({ phase: 'connected', worker, needsReconnect: false });
  },
  disconnect() {
    pairedAddress = null;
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
    if (!pending) {
      pending = probe().finally(() => { pending = null; notify(); });
      notify();
    }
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
      if (response.status === 403 && value.code === 'pairing-proof-required') { publish({ phase: 'proof-required', worker: null }); return; }
      if ((response.status === 409 && value.code === 'pairing-capacity') || response.status === 403) { publish({ phase: 'capacity', worker: null }); return; }
      if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.token)) throw Error();
      generalImageSessionSetup.offer(value.token);
      await this.discover();
      const checked = this.get();
      if (checked.phase === 'connected' && checked.needsReconnect) publish({ ...checked, needsReconnect: false });
    } catch { publish({ phase: 'absent', worker: null }); }
  },
};

/**
 * Ask calls this when it opens. On a browser that has connected before, or when this tab already holds an explicit
 * loopback address (such as an `#engine=` link offer), it runs the existing loopback check once per page load so the
 * chip and job list state a fact on first paint; a never-connected browser with no offer is never probed here.
 * Widening this (probing without either signal, or on every open) turns a quiet header into a network poll.
 */
export function probeEngineOnAskOpen(): Promise<void> {
  if (askOpenProbed || (current.seen !== true && !engineSeen() && generalImageSessionAddress() === null)) return Promise.resolve();
  askOpenProbed = true;
  return generalImageConnection.discover();
}
