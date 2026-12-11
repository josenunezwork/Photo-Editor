import { useSyncExternalStore } from 'react';
import { getPlatformHost, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import type { DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import { generalImageSessionSetup } from './generalImageSessionSetup';

// Starts the engine a desktop shell supervises, from the engine panel's Start button only. ADR 0255 rule 3: `start`
// answers a person's click, so `startDesktopEngine` takes the click itself and refuses anything else; the editor
// never calls `stop`. The pairing token goes straight into the same tab storage an `#engine=` link fills and is never
// kept here, logged or rendered.

/** What the panel shows: the shell's last reported state, and whether a click is waiting for the engine to pair. */
export interface DesktopEngineView {
  /** Null until the shell first answers. */
  readonly state: DesktopEngineState | null;
  /** A person clicked Start and the engine has not paired or failed yet. */
  readonly pending: boolean;
  /** The engine reached running but its pairing could not be used. */
  readonly pairingFailed: boolean;
}

/** A person's click on the Start button: the browser event, or React's wrapper of it. */
export interface PersonClick { readonly type: string }

export const DESKTOP_ENGINE_COPY = Object.freeze({
  'not-configured': 'This app isn’t set up to start the image engine yet.',
  notConfiguredWhere: 'Put a desktop.json file naming the engine’s folder in the app’s data folder (Library/Application Support/GIMPshop Desktop on a Mac), then start the engine.',
  stopped: 'The image engine is stopped.',
  starting: 'Starting the image engine…',
  running: 'The image engine is running. Connect to use it here.',
  draining: 'The image engine is finishing its last task before it stops.',
  'port-busy': 'Another image engine is already running on this computer, outside this app. Use that one, or quit it before starting the engine here.',
  failed: 'The image engine couldn’t start.',
  pairingFailed: 'The image engine started but couldn’t connect to this window.',
  start: 'Start Engine',
  connect: 'Connect',
  tryAgain: 'Try Again',
});

const INITIAL: DesktopEngineView = Object.freeze({ state: null, pending: false, pairingFailed: false });

export interface DesktopEngineStartDeps {
  readonly engine: () => PlatformEngineSection | null;
  /** Stores the pairing token as an engine offer; false when the offer store refused it. */
  readonly offer: (token: string) => boolean;
}

export function createDesktopEngineStart(deps: DesktopEngineStartDeps) {
  let view = INITIAL;
  let onPaired = null as (() => void) | null;
  let pairing = false;
  const listeners = new Set<() => void>();
  let detach = null as (() => void) | null;

  const publish = (next: Partial<DesktopEngineView>) => {
    view = Object.freeze({ ...view, ...next });
    for (const listener of listeners) listener();
  };

  const pair = async (engine: PlatformEngineSection) => {
    if (pairing) return;
    pairing = true;
    try {
      const reply = await engine.pairing({});
      const paired = reply.ok && deps.offer(reply.value.token);
      const done = onPaired;
      onPaired = null;
      publish({ pending: false, pairingFailed: !paired });
      if (paired) done?.();
    } catch {
      onPaired = null;
      publish({ pending: false, pairingFailed: true });
    } finally { pairing = false; }
  };

  // Pairing follows a click only: `pending` is set by `start` and nowhere else.
  const settle = (state: DesktopEngineState) => {
    publish({ state });
    if (!view.pending) return;
    const engine = deps.engine();
    if (state === 'running' && engine) { void pair(engine); return; }
    if (state !== 'starting' && state !== 'draining') { onPaired = null; publish({ pending: false }); }
  };

  const refresh = async () => {
    const engine = deps.engine();
    if (!engine) return;
    try {
      const reply = await engine.status({});
      if (reply.ok) publish({ state: reply.value.state });
    } catch { /* The next change event or click brings the state. */ }
  };

  return {
    get: (): DesktopEngineView => view,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        const engine = deps.engine();
        if (engine) {
          try { detach = engine.onChanged(status => settle(status.state)); } catch { detach = null; }
          void refresh();
        }
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) { try { detach?.(); } catch { /* Already gone. */ } detach = null; }
      };
    },
    /** Starts the engine for a person's click, then pairs this window once it runs and calls `paired`. */
    start: async (click: PersonClick, paired: () => void): Promise<void> => {
      if (click?.type !== 'click') return;
      const engine = deps.engine();
      if (!engine || view.pending) return;
      onPaired = paired;
      publish({ pending: true, pairingFailed: false });
      try {
        const reply = await engine.start({});
        if (reply.ok) settle(reply.value.state);
        else { onPaired = null; publish({ state: reply.code === 'not-configured' || reply.code === 'port-busy' ? reply.code : 'failed', pending: false }); }
      } catch {
        onPaired = null;
        publish({ state: 'failed', pending: false });
      }
    },
  };
}

export type DesktopEngineStart = ReturnType<typeof createDesktopEngineStart>;

export const desktopEngineStart: DesktopEngineStart = createDesktopEngineStart({
  engine: () => getPlatformHost().engine,
  offer: token => {
    generalImageSessionSetup.offer(token);
    return generalImageSessionSetup.getOffer() === token;
  },
});

const noSubscribe = () => () => undefined;
const nothing = () => null;

/** The desktop engine's view while the shell supervises one; null in a browser. */
export function useDesktopEngine(store: DesktopEngineStart = desktopEngineStart): DesktopEngineView | null {
  const present = getPlatformHost().engine !== null;
  return useSyncExternalStore(present ? store.subscribe : noSubscribe, present ? store.get : nothing, present ? store.get : nothing);
}
