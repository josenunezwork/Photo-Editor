/*
 * Asks the offline worker to store the larger everyday tools (public/sw.js `GIMPSHOP_WARM`; the list is decided in
 * scripts/offline-plan.ts) once this page has gone quiet, so they work offline the first time a person needs them.
 * Nothing is asked under data saver or on a 2G link. The worker keeps what arrived whole; anything missing is asked
 * for again when the browser comes back online and when a new build takes over.
 */

interface WarmConnection {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

/** The parts of the browser this needs; tests pass their own. */
export interface OfflineWarmEnvironment {
  readonly connection: () => WarmConnection | undefined;
  readonly online: () => boolean;
  /** Runs `task` once the page has been idle a while. */
  readonly whenIdle: (task: () => void) => void;
  readonly onOnline: (task: () => void) => void;
  readonly onNewWorker: (task: () => void) => void;
}

interface WarmableRegistration {
  readonly active: { postMessage(message: unknown): void } | null;
}

/** False under data saver or on a 2G link: the background download is for people it costs nothing extra. */
export function mayStoreInBackground(connection: WarmConnection | undefined): boolean {
  return connection?.saveData !== true && connection?.effectiveType !== '2g' && connection?.effectiveType !== 'slow-2g';
}

/** Long enough for the first photo to open before any background download starts. */
const SETTLE_MS = 10_000;

function browserEnvironment(): OfflineWarmEnvironment {
  return {
    connection: () => (navigator as Navigator & { connection?: WarmConnection }).connection,
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    whenIdle: (task) => {
      setTimeout(() => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 30_000 });
        else task();
      }, SETTLE_MS);
    },
    onOnline: (task) => { window.addEventListener('online', task); },
    onNewWorker: (task) => { navigator.serviceWorker.addEventListener('controllerchange', task); },
  };
}

export function scheduleOfflineWarm(registration: WarmableRegistration, environment: OfflineWarmEnvironment = browserEnvironment()): void {
  let waiting = false;
  const ask = () => {
    if (waiting || !environment.online()) return;
    waiting = true;
    environment.whenIdle(() => {
      waiting = false;
      if (!environment.online() || !mayStoreInBackground(environment.connection())) return;
      try {
        registration.active?.postMessage({ type: 'GIMPSHOP_WARM' });
      } catch {
        // A worker being replaced may refuse the message; the next build's own request covers it.
      }
    });
  };
  ask();
  environment.onOnline(ask);
  environment.onNewWorker(ask);
}
