/*
 * Service worker update lifecycle.
 *
 * The offline worker (public/sw.js) calls skipWaiting() + clients.claim()
 * unconditionally, so a freshly deployed worker activates and takes control of
 * already-open tabs the moment it installs. Those tabs keep running the *old*
 * in-memory JS bundle. The worker still serves them the old build's stored
 * chunks, but a chunk they never downloaded may no longer exist on the host, so
 * a feature used for the first time can fail until the user reloads.
 *
 * This module detects that transition and surfaces an explicit
 * "Update available — Reload" affordance instead. It never reloads the tab out
 * from under the user on its own: the reload only happens when the user asks
 * for it (see reloadForServiceWorkerUpdate). The controllerchange listener is a
 * guard that prevents a double reload if the controller swaps at the same
 * instant the user clicks, not an automatic-reload trigger.
 *
 * The watcher is written against minimal structural interfaces (not the DOM
 * lib types) so it can be unit-tested in a Node environment with hand-rolled
 * mock registration/worker objects.
 */
import { create } from 'zustand';

/** Minimal shape of a ServiceWorker we need to observe. */
export interface ObservableServiceWorker {
  readonly state: string;
  addEventListener(type: 'statechange', listener: () => void): void;
}

/** Minimal shape of a ServiceWorkerRegistration we need to observe. */
export interface ObservableServiceWorkerRegistration {
  readonly installing: ObservableServiceWorker | null;
  readonly waiting?: ObservableServiceWorker | null;
  addEventListener(type: 'updatefound', listener: () => void): void;
}

/** Minimal shape of navigator.serviceWorker we need to observe. */
export interface ObservableServiceWorkerContainer {
  readonly controller: unknown;
  addEventListener(type: 'controllerchange', listener: () => void): void;
}

export interface WatchForServiceWorkerUpdateOptions {
  /**
   * The controller container to observe. Defaults to navigator.serviceWorker.
   * Pass `null` to skip the controllerchange guard entirely (used in tests and
   * non-browser environments).
   */
  container?: ObservableServiceWorkerContainer | null;
  /** Reload implementation. Defaults to a guarded window.location.reload(). */
  reload?: () => void;
}

function defaultContainer(): ObservableServiceWorkerContainer | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  return navigator.serviceWorker as unknown as ObservableServiceWorkerContainer;
}

function defaultReload(): void {
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

const READY_WORKER_STATES = new Set(['installed', 'activating', 'activated']);

/**
 * Watch a service-worker registration for a *real* update — a new worker that
 * reaches the "installed", "activating", or "activated" state while this page
 * is already controlled by an older worker — and invoke `onUpdateReady`
 * exactly once when it happens.
 *
 * The callback receives a `reload` function it can wire to a "Reload" button;
 * calling it suppresses duplicate triggers within the same reload attempt while
 * remaining usable if the page stays alive after a cancelled `beforeunload`
 * prompt. A first-time install (no existing controller) is intentionally
 * ignored: there is no stale bundle to reconcile, and reloading a user's very
 * first visit would be hostile.
 */
export function watchForServiceWorkerUpdate(
  registration: ObservableServiceWorkerRegistration,
  onUpdateReady: (reload: () => void) => void,
  options: WatchForServiceWorkerUpdateOptions = {},
): void {
  const container = options.container === undefined ? defaultContainer() : options.container;
  const reload = options.reload ?? defaultReload;

  let announced = false;
  let reloading = false;
  let reloadRequested = false;

  const triggerReload = () => {
    reloading = true;
    // Clear the in-flight guard on the next tick so a page that stays alive
    // after a cancelled beforeunload prompt can still click Reload again.
    setTimeout(() => {
      reloading = false;
      reloadRequested = false;
    }, 0);
    reload();
  };

  // Reload the page only because the user asked to. Marking reloadRequested
  // and reloading suppresses duplicate same-turn clicks and controllerchange
  // swaps within the same reload attempt.
  const runReload = () => {
    reloadRequested = true;
    if (reloading) {
      return;
    }
    triggerReload();
  };

  const announce = () => {
    if (announced) {
      return;
    }
    announced = true;
    onUpdateReady(runReload);
  };

  const trackInstalling = (worker: ObservableServiceWorker | null | undefined) => {
    // Only a page that is already controlled has an old bundle to reconcile;
    // the absence of a controller means this is a first install, not an update.
    if (!worker || !container?.controller) {
      return;
    }

    const evaluate = () => {
      if (READY_WORKER_STATES.has(worker.state)) {
        announce();
      }
    };

    worker.addEventListener('statechange', evaluate);
    // The worker may already be 'installed', 'activating', or 'activated' by
    // the time we attach (e.g. skipWaiting() inside install), so evaluate its
    // current state immediately too.
    evaluate();
  };

  registration.addEventListener('updatefound', () => {
    trackInstalling(registration.installing);
  });

  // An update that finished installing before we started watching leaves a
  // waiting worker; surface it without needing a fresh updatefound event.
  trackInstalling(registration.waiting);

  if (container) {
    container.addEventListener('controllerchange', () => {
      // Do NOT reload just because the controller changed — with unconditional
      // skipWaiting that happens on every deploy and would silently interrupt
      // the user's work. Only honour a reload the user already requested, and
      // never twice in the same reload attempt.
      if (!reloadRequested || reloading) {
        return;
      }
      triggerReload();
    });
  }
}

interface ServiceWorkerUpdateState {
  /** True once a real update has installed under an open, controlled tab. */
  updateReady: boolean;
  /**
   * True once the user has put the notice away for this session.
   *
   * Reloading is not neutral in a photo editor — it is exactly the moment a
   * user has unsaved work — so a banner whose only control is Reload left
   * anyone who was not ready with a permanent strip and no exit. Deliberately
   * session-scoped and never persisted: the update still applies on the next
   * ordinary reload, so dismissing promises nothing.
   */
  noticeDismissed: boolean;
  /** Reload the tab to pick up the new bundle. No-op until an update is ready. */
  reload: () => void;
  /** Record that an update is ready and how to activate it. Idempotent-safe. */
  markUpdateReady: (reload: () => void) => void;
  /** Put the notice away for this session without reloading. */
  dismissUpdateNotice: () => void;
}

/**
 * Tiny store bridging the (React-external) service-worker registration in
 * main.tsx to the in-app "Update available" banner rendered from AppShell.
 */
export const useServiceWorkerUpdateStore = create<ServiceWorkerUpdateState>((set) => ({
  updateReady: false,
  noticeDismissed: false,
  reload: () => {},
  // Leaves `noticeDismissed` alone: a second waiting worker in the same session
  // must not resurrect a notice the user already put away.
  markUpdateReady: (reload) => set({ updateReady: true, reload }),
  dismissUpdateNotice: () => set({ noticeDismissed: true }),
}));

/** Imperative entry point for main.tsx's registration callback. */
export function markServiceWorkerUpdateReady(reload: () => void): void {
  useServiceWorkerUpdateStore.getState().markUpdateReady(reload);
}

/** Trigger the pending reload (used by the banner's Reload button). */
export function reloadForServiceWorkerUpdate(): void {
  useServiceWorkerUpdateStore.getState().reload();
}
