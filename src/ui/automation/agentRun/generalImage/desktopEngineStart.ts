import { useSyncExternalStore } from 'react';
import { APP_SHORT_NAME } from '@/lib/brand';
import { getPlatformHost, type EngineRestartOutcome, type PlatformBackgroundSection, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import type { DesktopEngineSetup, DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import { generalImageConnection } from './generalImageConnection';
import { generalImageSessionSetup } from './generalImageSessionSetup';

// Starts and restarts the engine a desktop shell supervises, from the engine panel's Start and Restart buttons only.
// ADR 0255 rule 3: `start` and `stop` answer a person's click, so `start` and `restart` take the click itself and
// refuse anything else; `stop` is called by `restart` alone. The pairing token goes straight into the same tab storage an `#engine=` link fills and is never
// kept here, logged or rendered.

/** What the panel shows: the shell's last reported state, and whether a click is waiting for the engine to pair. */
export interface DesktopEngineView {
  /** Null until the shell first answers. */
  readonly state: DesktopEngineState | null;
  /** A person clicked Start and the engine has not paired or failed yet. */
  readonly pending: boolean;
  /** The engine reached running but its pairing could not be used. */
  readonly pairingFailed: boolean;
  /** A person clicked Restart and the engine has not reported stopped yet. */
  readonly stopping: boolean;
  /** The last restart's stop step failed or timed out; the engine was not started again. */
  readonly stopFailed: boolean;
  /** The shell's engine setup (runtime, sandbox, planner); null until it answers, or on a shell without `engine.setup`. */
  readonly setup: DesktopEngineSetup | null;
}

/** A person's click on the Start button: the browser event, or React's wrapper of it. */
export interface PersonClick { readonly type: string }

export const DESKTOP_ENGINE_COPY = Object.freeze({
  'not-configured': `This app’s image engine is missing. Reinstall ${APP_SHORT_NAME}.`,
  // A development build that runs the engine from a repository checkout (`engine.setup` runtime `repo`) keeps the old help.
  devNotConfigured: 'This app isn’t set up to start the image engine yet.',
  notConfiguredWhere: 'Put a desktop.json file naming the engine’s folder in the app’s data folder (Library/Application Support/GIMPshop Desktop on a Mac), then start the engine.',
  stopped: 'The image engine is stopped.',
  starting: 'Starting the image engine…',
  running: 'The image engine is running. Connect to use it here.',
  draining: 'The image engine is finishing its last task before it stops.',
  'port-busy': 'Another image engine is already running on this computer, outside this app. Use that one, or quit it before starting the engine here.',
  failed: 'The image engine couldn’t start.',
  pairingFailed: 'The image engine started but couldn’t connect to this window.',
  start: 'Turn On Image Engine',
  connect: 'Connect',
  tryAgain: 'Try Again',
  restartReason: 'Restart the image engine to connect it to this window again.',
  restart: 'Restart Image Engine',
  restartStopsRun: 'Restarting stops the current run.',
  restartConfirm: 'Stop Run and Restart',
  stopping: 'Stopping the image engine…',
  stopFailed: 'The image engine didn’t stop. Try again, or quit and reopen the app.',
  needsAccount: 'The image engine needs an AI tool or an API key to plan with.',
  setUpAccounts: 'Open Power…',
});

/** How long a restart waits for the engine to report stopped: above the shell's own 135-second drain wait. */
export const DESKTOP_ENGINE_STOP_TIMEOUT_MS = 150_000;

// States in which no engine of this app runs, so a new one can be started (port-busy: only an outside engine is left,
// and the start that follows says so).
const STOPPED_STATES: ReadonlySet<DesktopEngineState> = new Set(['stopped', 'failed', 'not-configured', 'port-busy']);

const INITIAL: DesktopEngineView = Object.freeze({ state: null, pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });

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
  let attachedEngine = null as PlatformEngineSection | null;
  let startEpoch = 0;
  let launching = false;
  // Set while a restart waits for the stopped state; `settle` resolves it from a change event.
  let onStopped = null as ((state: DesktopEngineState) => void) | null;

  const publish = (next: Partial<DesktopEngineView>) => {
    view = Object.freeze({ ...view, ...next });
    for (const listener of listeners) listener();
  };

  // Keep the shell's change listener attached while a start or restart is in flight even if the last door closes,
  // so `pending` and `stopping` always settle instead of stranding the store and blocking the next Start click.
  const ensureAttached = (engine: PlatformEngineSection) => {
    if (detach !== null && attachedEngine === engine) return;
    if (detach !== null) { try { detach(); } catch { /* Already gone. */ } detach = null; attachedEngine = null; }
    try { detach = engine.onChanged(status => settle(status.state)); attachedEngine = engine; } catch { detach = null; attachedEngine = null; }
  };

  const detachIfIdle = () => {
    if (listeners.size > 0 || view.pending || view.stopping || pairing) return;
    try { detach?.(); } catch { /* Already gone. */ }
    detach = null;
    attachedEngine = null;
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
    } finally {
      pairing = false;
      detachIfIdle();
    }
  };

  // Read-only: what the engine is set up with. A failed or missing `engine.setup` keeps the last answer.
  const readSetup = async () => {
    const engine = deps.engine();
    if (!engine || typeof engine.setup !== 'function') return;
    try {
      const reply = await engine.setup({});
      if (reply.ok) publish({ setup: reply.value });
    } catch { /* The next state change asks again. */ }
  };

  // Pairing follows a click only: `pending` is set by `start` and nowhere else.
  const settle = (state: DesktopEngineState, readSetupOnChange = true) => {
    const changed = state !== view.state;
    publish({ state });
    if (changed && readSetupOnChange) void readSetup();
    onStopped?.(state);
    if (!view.pending) { detachIfIdle(); return; }
    const engine = deps.engine();
    if (state === 'running' && engine) { void pair(engine); return; }
    if (state !== 'starting' && state !== 'draining') {
      onPaired = null;
      publish({ pending: false });
      detachIfIdle();
    }
  };

  const refresh = async () => {
    const engine = deps.engine();
    if (!engine) return;
    const epoch = startEpoch;
    try {
      const reply = await engine.status({});
      if (reply.ok) {
        // Ignore a pre-click status snapshot if Start or Restart began while `status()` was in flight.
        if (epoch === startEpoch && !launching) settle(reply.value.state, false);
        else if (!view.pending && !view.stopping) publish({ state: reply.value.state });
      }
    } catch { /* The next change event or click brings the state. */ }
    await readSetup();
  };

  return {
    get: (): DesktopEngineView => view,
    /** Asks the shell for the engine setup again, after the Accounts dialog may have changed it. */
    refreshSetup: (): Promise<void> => readSetup(),
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        const engine = deps.engine();
        if (engine) {
          ensureAttached(engine);
          void refresh();
        }
      }
      return () => {
        listeners.delete(listener);
        detachIfIdle();
      };
    },
    /** Starts the engine for a person's click, then pairs this window once it runs and calls `paired`. */
    start: async (click: PersonClick, paired: () => void): Promise<void> => {
      if (click?.type !== 'click') return;
      const engine = deps.engine();
      if (!engine || view.pending || view.stopping) return;
      await launch(engine, paired);
    },
    /** Stops the engine for a person's click, waits until it reports stopped, then starts and pairs it as `start` does. */
    restart: async (click: PersonClick, paired: () => void): Promise<void> => {
      if (click?.type !== 'click') return;
      const engine = deps.engine();
      if (!engine || view.pending || view.stopping) return;
      ensureAttached(engine);
      startEpoch += 1;
      publish({ stopping: true, stopFailed: false, pairingFailed: false });
      const stopped = await stop(engine);
      publish({ stopping: false, stopFailed: !stopped });
      if (stopped) await launch(engine, paired);
      else detachIfIdle();
    },
  };

  async function launch(engine: PlatformEngineSection, paired: () => void) {
    ensureAttached(engine);
    startEpoch += 1;
    launching = true;
    onPaired = paired;
    publish({ pending: true, pairingFailed: false });
    try {
      const reply = await engine.start({});
      launching = false;
      if (reply.ok) settle(reply.value.state);
      else { onPaired = null; publish({ state: reply.code === 'not-configured' || reply.code === 'port-busy' ? reply.code : 'failed', pending: false }); }
    } catch {
      launching = false;
      onPaired = null;
      publish({ state: 'failed', pending: false });
    } finally {
      launching = false;
      detachIfIdle();
    }
  }

  // True once the engine reports a stopped state, from the stop reply or a change event; false on an error reply, a
  // thrown bridge or the timeout.
  function stop(engine: PlatformEngineSection): Promise<boolean> {
    return new Promise<boolean>(resolve => {
      let timer = null as ReturnType<typeof setTimeout> | null;
      const finish = (result: boolean) => {
        if (timer === null) return;
        clearTimeout(timer);
        timer = null;
        onStopped = null;
        resolve(result);
      };
      timer = setTimeout(() => finish(false), DESKTOP_ENGINE_STOP_TIMEOUT_MS);
      onStopped = state => { if (STOPPED_STATES.has(state)) finish(true); };
      engine.stop({}).then(reply => {
        if (!reply.ok) { finish(false); return; }
        publish({ state: reply.value.state });
        if (STOPPED_STATES.has(reply.value.state)) finish(true);
      }, () => finish(false));
    });
  }
}

export type DesktopEngineStart = ReturnType<typeof createDesktopEngineStart>;

export const desktopEngineStart: DesktopEngineStart = createDesktopEngineStart({
  engine: () => getPlatformHost().engine,
  offer: token => {
    generalImageSessionSetup.offer(token);
    return generalImageSessionSetup.getOffer() === token;
  },
});

/**
 * Restarts for a choice just saved on the Power screen, only once the engine itself agreed that nothing is open
 * (`holdForRestart`). This page's own `working` covers Ask's task panel alone, so it can say no but never yes. The engine
 * cannot see a Method run that works on the device between two of its requests, so the shell is asked for open runs first.
 */
export async function restartEngineForChoice(
  click: PersonClick, store: DesktopEngineStart = desktopEngineStart,
  connection: Pick<typeof generalImageConnection, 'get' | 'discover' | 'holdForRestart'> = generalImageConnection,
  background: Pick<PlatformBackgroundSection, 'status'> | null = getPlatformHost().background,
): Promise<EngineRestartOutcome> {
  const { phase, working } = connection.get();
  const moving = () => store.get().pending || store.get().stopping;
  if (click?.type !== 'click') return 'next-start';
  if (working === true) return 'busy';
  if (phase !== 'connected' || moving()) return 'next-start';
  const runs = await background?.status?.({});
  if (!runs?.ok) return 'next-start';
  if (runs.value.held) return 'busy';
  // A Start or Restart pressed while the engine answered has its own way to go.
  const hold = await connection.holdForRestart();
  if (hold === 'busy') return 'busy';
  if (hold !== 'held' || moving()) return 'next-start';
  await store.restart(click, () => void connection.discover());
  // `restart` resolves once the start was asked for; the engine then still has to run and pair.
  await new Promise<void>(resolve => {
    let unsubscribe = null as (() => void) | null;
    let settled = false;
    const check = () => {
      const view = store.get();
      if (settled || view.pending || view.stopping) return;
      settled = true;
      unsubscribe?.();
      resolve();
    };
    unsubscribe = store.subscribe(check);
    if (settled) unsubscribe(); else check();
  });
  const after = store.get();
  return after.state === 'running' && !after.pairingFailed && !after.stopFailed ? 'restarted' : 'failed';
}

// The Power screen is a layer below Ask and may not import it, so Ask hands it the restart.
const windowRestart = getPlatformHost().engine?.windowRestart;
if (windowRestart) windowRestart.current = click => restartEngineForChoice(click);

const noSubscribe = () => () => undefined;
const nothing = () => null;

/** The desktop engine's view while the shell supervises one; null in a browser. */
export function useDesktopEngine(store: DesktopEngineStart = desktopEngineStart): DesktopEngineView | null {
  const present = getPlatformHost().engine !== null;
  return useSyncExternalStore(present ? store.subscribe : noSubscribe, present ? store.get : nothing, present ? store.get : nothing);
}
