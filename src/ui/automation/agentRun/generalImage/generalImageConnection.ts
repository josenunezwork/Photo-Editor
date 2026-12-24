import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { EngineProbeInput, EngineProbeResult } from './runEngineProbe';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { parseGeneralImagePairing } from '@/lib/automation/generalImage/discovery';
import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { qualityEngineLink } from '@/lib/run/quality/engineLink';
import { setEngineLinkTaker } from '@/lib/shell/engineOffer';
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
/** The person pressed Disconnect here: this tab asks no other tab for the link until they bring it one themselves. */
let disconnectedHere = false;
/** The link this tab held when Disconnect was pressed in another one. It keeps its own connection and hands that link to nobody. */
let withdrawn: string | null = null;
/** Moves on every Disconnect in any tab, so a link already on its way here is dropped. */
let disconnects = 0;
/** Moves when the person opens a link or presses Disconnect in this tab. A link still being checked by then is dropped: the later act stands. */
let linkActs = 0;
let lastOffer: string | null = generalImageSessionSetup.getOffer();
// A fresh offer supersedes an earlier in-memory pairing (for example, a desktop restart or hash link in the same tab).
generalImageSessionSetup.subscribe(() => {
  const nextOffer = generalImageSessionSetup.getOffer();
  if (nextOffer === lastOffer) return;
  lastOffer = nextOffer;
  if (nextOffer !== null) { pairedAddress = null; challenge = null; wrongVersion = false; disconnectedHere = false; }
});
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const publish = (value: EngineConnection) => {
  if (value.phase === 'connected' && !current.seen) { try { localStorage.setItem(ENGINE_SEEN_STORAGE_KEY, '1'); } catch { /* Remembered for this page load only. */ } }
  current = { ...value, working: value.working ?? current.working, needsReconnect: value.needsReconnect ?? current.needsReconnect, seen: value.phase === 'connected' || current.seen === true };
  if (QUALITY_CHOICE_ON) qualityEngineLink.connected(value.phase === 'connected' ? generalImageSessionAddress() : null, async address => (await import('@/lib/automation/generalImage/client')).createQualityChoiceClient(address));
  notify();
};
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function generalImageSessionAddress(): string | null {
  const offer = generalImageSessionSetup.getOffer();
  return generalImageSessionSetup.get()?.pairingAddress ?? pairedAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
}

/** The bare link of the connection this tab holds, or null. */
const heldLink = (): string | null => parseGeneralImagePairing(generalImageSessionAddress() ?? '')?.token ?? null;

/**
 * How a tab without the engine's link gets it from a connected tab of this browser (ADR 0097 as amended). The question
 * goes out on one shared channel and carries no secret; the answer comes back on a channel named by that question's own
 * random id, so a tab that did not ask is never sent the link. `held` only asks whether a tab could answer; `link` is
 * asked by `connect()` alone, which only the person's press calls.
 */
const LINK_CHANNEL = 'gimpshop-engine-link-v1';
/** How long the other tabs have to say they are looking, and then to finish checking that their engine still answers. */
const LINK_REPLY_MS = 250, LINK_CHECK_MS = 6_000;
const linkChannel = openLinkChannel();

function openLinkChannel(): BroadcastChannel | null {
  if (!(typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__) || typeof BroadcastChannel !== 'function') return null;
  try {
    const channel = new BroadcastChannel(LINK_CHANNEL);
    channel.onmessage = event => { void answerOtherTab(event.data as unknown); };
    return channel;
  } catch { return null; }
}

const mayHandOn = (): string | null => {
  const token = current.phase === 'connected' ? heldLink() : null;
  return token !== withdrawn ? token : null;
};

async function answerOtherTab(message: unknown): Promise<void> {
  if (message === 'disconnected') { withdrawn = heldLink(); disconnects += 1; return; }
  const { ask, id } = (typeof message === 'object' && message !== null ? message : {}) as { ask?: unknown; id?: unknown };
  const held = mayHandOn();
  if ((ask !== 'held' && ask !== 'link') || typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || held === null) return;
  try {
    const reply = new BroadcastChannel(`${LINK_CHANNEL}:${id}`);
    try {
      reply.postMessage('checking');
      // This tab may not have noticed that its engine stopped; a link that no longer works helps nobody.
      const answer = await probeEngineConnection({ kind: 'status', address: `${GENERAL_IMAGE_WORKER_ORIGIN}#${held}` });
      const works = answer?.kind === 'status' || answer?.kind === 'timeout';
      if (!works) void generalImageConnection.discover();
      reply.postMessage(!works || mayHandOn() !== held ? 'none' : ask === 'link' ? held : 'held');
    } finally { reply.close(); }
  } catch { /* The other tab stops waiting and says where the link is. */ }
}

/** The first connected tab's answer: `held`, or the link itself; null when no tab has one. */
function askOtherTabs(ask: 'held' | 'link'): Promise<string | null> {
  if (!linkChannel || disconnectedHere) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const id = crypto.randomUUID();
      const reply = new BroadcastChannel(`${LINK_CHANNEL}:${id}`);
      const asked = Date.now();
      let checking = 0;
      const finish = (answer: string | null) => { clearTimeout(timer); reply.close(); resolve(answer); };
      const waitFor = (ms: number) => setTimeout(() => finish(null), ms);
      let timer = waitFor(LINK_REPLY_MS);
      reply.onmessage = event => {
        const answer = event.data as unknown;
        if (answer === 'checking' || answer === 'none') {
          checking += answer === 'checking' ? 1 : -1;
          clearTimeout(timer);
          timer = waitFor(checking > 0 ? LINK_CHECK_MS : Math.max(0, LINK_REPLY_MS - (Date.now() - asked)));
        } else if (ask === 'held' ? answer === 'held' : validSecret(answer)) finish(answer as string);
      };
      linkChannel.postMessage({ ask, id });
    } catch { resolve(null); }
  });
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
    // A link that arrived meanwhile (opened in this tab as its window came back into focus) is checked, not talked over.
    if (generalImageSessionAddress() !== null) return probe();
    if (response?.kind !== 'response') throw Error();
    if (response.status === 403) { challenge = null; wrongVersion = false; publish({ phase: 'origin-refused', worker: null }); return; }
    const value = response.value as { version?: unknown; challenge?: unknown; proofRequired?: unknown };
    if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.challenge)) throw Error();
    if (wrongVersion) { challenge = null; publish({ phase: 'wrong-version', worker: null }); return; }
    if (value.proofRequired === true) {
      challenge = null;
      const elsewhere = await askOtherTabs('held');
      if (generalImageSessionAddress() !== null) return probe();
      publish({ phase: elsewhere === null || disconnectedHere ? 'proof-required' : 'found', worker: null }); return;
    }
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
    if (address) { pairedAddress = address; disconnectedHere = false; }
    publish({ phase: 'connected', worker, needsReconnect: false });
  },
  /**
   * This tab lets go of the link, drops one it is still checking and asks no other tab for one. Every other tab where
   * this module has loaded stops handing on the link it holds, but keeps its own connection until its own Disconnect, as
   * a set, a method or a send may be running on it. This is all held in memory: a tab that loads the module later, or is
   * reloaded, with the link in tab storage can hand it on again, still only to a press.
   */
  disconnect() {
    pairedAddress = null;
    disconnectedHere = true;
    disconnects += 1;
    linkActs += 1;
    linkChannel?.postMessage('disconnected');
    generalImageSessionSetup.clear();
    publish({ phase: 'checking', worker: null, needsReconnect: false });
    return this.discover();
  },
  /** The engine's own link, opened by the person in this running tab: the same offer as at boot, taken in place. */
  async takeLink(token: string): Promise<void> {
    const held = heldLink(), act = linkActs += 1;
    disconnectedHere = false; withdrawn = null;
    if (token === held) return this.discover();
    if (held !== null && current.phase === 'connected') {
      const answer = await probeEngineConnection({ kind: 'status', address: `${GENERAL_IMAGE_WORKER_ORIGIN}#${token}` });
      if (act !== linkActs) return;
      if (answer?.kind !== 'status' && answer?.kind !== 'wrong-version') {
        // A link that doesn't work may not end a connection that does, or the work and choices on it.
        await this.discover();
        if (act !== linkActs || heldLink() !== null) return;
      } else if (heldLink() === held) this.transportFailed(); // Forms here are bound to the engine that is gone; Reconnect rebinds them.
    }
    generalImageSessionSetup.offer(token);
    return this.discover();
  },
  reconnect(): Promise<void> {
    // An offer permits status checks and pairing, while remembered choices also admit local photo warmup.
    generalImageSessionSetup.offerForReview();
    return this.connect();
  },
  /**
   * `held` only when the engine itself says nothing is open, and from then on it refuses new work for a few seconds.
   * `unknown` for an engine too old to know the question, or a silent one.
   */
  async holdForRestart(): Promise<'held' | 'busy' | 'unknown'> {
    const token = heldLink();
    if (token === null) return 'unknown';
    const answer = await probeEngineConnection({ kind: 'restart-hold', token });
    const status = answer?.kind === 'response' ? answer.status : null;
    return status === 200 ? 'held' : status === 409 ? 'busy' : 'unknown';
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
    if (!challenge) {
      if (current.phase === 'found') await joinThroughOtherTab();
      return;
    }
    try {
      const response = await probeEngineConnection({ kind: 'connect', challenge });
      if (response?.kind !== 'response') throw Error();
      const value = response.value as { version?: unknown; token?: unknown; code?: unknown };
      if (response.status === 403 && value.code === 'pairing-proof-required') { publish({ phase: 'proof-required', worker: null }); return; }
      if ((response.status === 409 && value.code === 'pairing-capacity') || response.status === 403) { publish({ phase: 'capacity', worker: null }); return; }
      if (!response.ok || value.version !== 'engine-connect-v1' || !validSecret(value.token)) throw Error();
      generalImageSessionSetup.offer(value.token);
      await settleConnect();
    } catch { publish({ phase: 'absent', worker: null }); }
  },
};

/** Checks the link a press just brought; the press also answers a lost connection's Reconnect. */
async function settleConnect(): Promise<void> {
  await generalImageConnection.discover();
  if (current.phase === 'connected' && current.needsReconnect) publish({ ...current, needsReconnect: false });
}

async function joinThroughOtherTab(): Promise<void> {
  const before = disconnects;
  const token = await askOtherTabs('link');
  // The person's own link may have arrived while this tab waited; it stands.
  if (generalImageSessionAddress() === null) {
    if (token === null || before !== disconnects) { publish({ phase: 'proof-required', worker: null }); return; }
    generalImageSessionSetup.borrow(token);
  }
  await settleConnect();
}

if (typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__) setEngineLinkTaker(token => { void generalImageConnection.takeLink(token); });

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
