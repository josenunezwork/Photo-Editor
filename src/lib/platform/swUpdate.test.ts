import { describe, expect, it, vi } from 'vitest';

import {
  markServiceWorkerUpdateReady,
  registerServiceWorkerUpdateReload,
  reloadForServiceWorkerUpdate,
  requestServiceWorkerUpdateReload,
  scheduleServiceWorkerUpdateChecks,
  SERVICE_WORKER_UPDATE_CHECK_INTERVAL_MS,
  useServiceWorkerUpdateStore,
  watchForServiceWorkerUpdate,
  type ObservableServiceWorker,
  type ObservableServiceWorkerContainer,
  type ObservableServiceWorkerRegistration,
} from './swUpdate';

/** Hand-rolled ServiceWorker whose state can be advanced to fire statechange. */
class MockWorker implements ObservableServiceWorker {
  state: string;
  private readonly listeners: Array<() => void> = [];

  constructor(state = 'installing') {
    this.state = state;
  }

  addEventListener(_type: 'statechange', listener: () => void): void {
    this.listeners.push(listener);
  }

  transitionTo(state: string): void {
    this.state = state;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

class MockRegistration implements ObservableServiceWorkerRegistration {
  installing: MockWorker | null = null;
  waiting: MockWorker | null = null;
  private readonly updateFound: Array<() => void> = [];

  addEventListener(_type: 'updatefound', listener: () => void): void {
    this.updateFound.push(listener);
  }

  /** Simulate the browser discovering a new worker in the installing slot. */
  fireUpdateFound(worker: MockWorker): void {
    this.installing = worker;
    for (const listener of [...this.updateFound]) {
      listener();
    }
  }
}

class MockContainer implements ObservableServiceWorkerContainer {
  controller: unknown;
  private readonly controllerChange: Array<() => void> = [];

  constructor(controller: unknown) {
    this.controller = controller;
  }

  addEventListener(_type: 'controllerchange', listener: () => void): void {
    this.controllerChange.push(listener);
  }

  fireControllerChange(): void {
    for (const listener of [...this.controllerChange]) {
      listener();
    }
  }
}

describe('watchForServiceWorkerUpdate', () => {
  it('does not prompt on a first install (no existing controller)', () => {
    const registration = new MockRegistration();
    const container = new MockContainer(null); // never controlled before
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    worker.transitionTo('installed');
    worker.transitionTo('activated');

    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('prompts when an update installs while the page is already controlled', () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' }); // an old worker controls us
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    expect(onUpdateReady).not.toHaveBeenCalled(); // still only installing

    worker.transitionTo('installed');
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('prompts only once across a double update (two updatefound cycles)', () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

    const first = new MockWorker();
    registration.fireUpdateFound(first);
    first.transitionTo('installed');

    const second = new MockWorker();
    registration.fireUpdateFound(second);
    second.transitionTo('installed');

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('surfaces an already-waiting worker without a fresh updatefound event', () => {
    const registration = new MockRegistration();
    registration.waiting = new MockWorker('installed');
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('reloads at most once, and only after the user requests it', () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const reload = vi.fn();
    const captured: { requestReload: (() => void) | null } = { requestReload: null };

    watchForServiceWorkerUpdate(
      registration,
      (r) => {
        captured.requestReload = r;
      },
      { container, reload },
    );

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    worker.transitionTo('installed');

    // A controller swap before the user asks must NOT reload the tab.
    container.fireControllerChange();
    expect(reload).not.toHaveBeenCalled();

    // The user clicks Reload.
    expect(captured.requestReload).not.toBeNull();
    captured.requestReload?.();
    expect(reload).toHaveBeenCalledTimes(1);

    // A late controllerchange (or a second click) must not reload again.
    container.fireControllerChange();
    captured.requestReload?.();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each(['activating', 'activated'] as const)(
    'announces an update worker already in %s state when the page is controlled',
    (state) => {
      const registration = new MockRegistration();
      const container = new MockContainer({ scriptURL: 'sw.js' });
      const onUpdateReady = vi.fn();

      watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

      // public/sw.js calls skipWaiting() inside install, so a worker can already be
      // activating or activated before updatefound attaches statechange.
      registration.fireUpdateFound(new MockWorker(state));

      expect(onUpdateReady).toHaveBeenCalledTimes(1);
    },
  );

  it('allows Reload to be clicked again if the page stays alive after a cancelled beforeunload', async () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const reload = vi.fn();
    let requestReload = null as (() => void) | null;

    watchForServiceWorkerUpdate(
      registration,
      (r) => { requestReload = r; },
      { container, reload },
    );

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    worker.transitionTo('installed');

    // First click triggers reload; user cancels beforeunload so the page stays alive.
    requestReload?.();
    expect(reload).toHaveBeenCalledTimes(1);

    // After the in-flight guard clears, clicking Reload again still works.
    await new Promise((resolve) => setTimeout(resolve, 0));
    requestReload?.();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not auto-reload on controllerchange when the user never asked', () => {
    const registration = new MockRegistration();
    const container = new MockContainer(null); // first install
    const reload = vi.fn();

    watchForServiceWorkerUpdate(registration, () => {}, { container, reload });

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    worker.transitionTo('installed');
    container.fireControllerChange();

    expect(reload).not.toHaveBeenCalled();
  });

  it('observes a worker already in registration.installing on entry', () => {
    const registration = new MockRegistration();
    const installingWorker = new MockWorker('installing');
    registration.installing = installingWorker;
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });
    expect(onUpdateReady).not.toHaveBeenCalled();

    installingWorker.transitionTo('installed');
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('announces on controllerchange for an already-controlled tab without auto-reloading', () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const onUpdateReady = vi.fn();
    const reload = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload });

    // Another tab activated a newer worker and claimed this tab without updatefound here.
    container.fireControllerChange();

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays silent on first-install controllerchange, then announces on a later controllerchange', () => {
    const registration = new MockRegistration();
    const container = new MockContainer(null); // first install
    const onUpdateReady = vi.fn();
    const reload = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload });

    // First install's clients.claim() flips hadController without announcing.
    container.fireControllerChange();
    expect(onUpdateReady).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // A later deploy claimed from another tab now announces without reloading.
    container.fireControllerChange();
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('scheduleServiceWorkerUpdateChecks', () => {
  class MockEventTarget<T extends string> {
    private readonly listeners = new Map<T, Set<() => void>>();

    addEventListener(type: T, listener: () => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: T, listener: () => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    fire(type: T): void {
      for (const listener of [...(this.listeners.get(type) ?? [])]) {
        listener();
      }
    }
  }

  it('calls registration.update() on visible and online, throttled to 60 minutes, and skips offline', () => {
    const visibilityTarget = new MockEventTarget<'visibilitychange'>();
    const onlineTarget = new MockEventTarget<'online'>();
    const update = vi.fn(() => Promise.reject(new Error('network blip')));
    let currentTime = 1_000_000;
    let online = false;
    let visibility = 'hidden';

    const stop = scheduleServiceWorkerUpdateChecks(
      { update },
      {
        now: () => currentTime,
        isOnline: () => online,
        visibilityState: () => visibility,
        visibilityTarget,
        onlineTarget,
      },
    );

    // Hidden transition is ignored.
    visibilityTarget.fire('visibilitychange');
    expect(update).not.toHaveBeenCalled();

    // Visible while offline is skipped and must not consume the throttle window.
    visibility = 'visible';
    visibilityTarget.fire('visibilitychange');
    expect(update).not.toHaveBeenCalled();

    // Coming online triggers an update check immediately.
    online = true;
    onlineTarget.fire('online');
    expect(update).toHaveBeenCalledTimes(1);

    // Another visible transition within 60 minutes is throttled.
    currentTime += SERVICE_WORKER_UPDATE_CHECK_INTERVAL_MS - 1;
    visibilityTarget.fire('visibilitychange');
    expect(update).toHaveBeenCalledTimes(1);

    // Once 60 minutes have elapsed, returning to visibility checks again.
    currentTime += 1;
    visibilityTarget.fire('visibilitychange');
    expect(update).toHaveBeenCalledTimes(2);

    // Cleanup detaches listeners.
    stop();
    currentTime += SERVICE_WORKER_UPDATE_CHECK_INTERVAL_MS;
    visibilityTarget.fire('visibilitychange');
    onlineTarget.fire('online');
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe('useServiceWorkerUpdateStore', () => {
  it('starts clean and flips ready when marked', () => {
    useServiceWorkerUpdateStore.setState({ updateReady: false, reload: () => {} });
    expect(useServiceWorkerUpdateStore.getState().updateReady).toBe(false);

    const reload = vi.fn();
    markServiceWorkerUpdateReady(reload);

    expect(useServiceWorkerUpdateStore.getState().updateReady).toBe(true);
    reloadForServiceWorkerUpdate();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets the notice be put away for the session without a second update reviving it', () => {
    // D3-6 — reloading is not neutral in a photo editor, so a banner whose only
    // control was Reload had no exit. Dismissal is session state, and a later
    // waiting worker must not undo it.
    useServiceWorkerUpdateStore.setState({
      noticeDismissed: false,
      reload: () => {},
      updateReady: false,
    });

    markServiceWorkerUpdateReady(vi.fn());
    expect(useServiceWorkerUpdateStore.getState().noticeDismissed).toBe(false);

    useServiceWorkerUpdateStore.getState().dismissUpdateNotice();
    expect(useServiceWorkerUpdateStore.getState().noticeDismissed).toBe(true);
    expect(useServiceWorkerUpdateStore.getState().updateReady).toBe(true);

    markServiceWorkerUpdateReady(vi.fn());
    expect(useServiceWorkerUpdateStore.getState().noticeDismissed).toBe(true);
  });

  it('routes requestServiceWorkerUpdateReload through the registered guarded handler and falls back after unregister', () => {
    const rawReload = vi.fn();
    const guardedReload = vi.fn();
    useServiceWorkerUpdateStore.setState({ noticeDismissed: false, reloading: false, reload: () => {}, updateReady: false });
    markServiceWorkerUpdateReady(rawReload);

    const unregister = registerServiceWorkerUpdateReload(guardedReload);
    requestServiceWorkerUpdateReload();
    expect(guardedReload).toHaveBeenCalledTimes(1);
    expect(rawReload).not.toHaveBeenCalled();

    unregister();
    requestServiceWorkerUpdateReload();
    expect(rawReload).toHaveBeenCalledTimes(1);
  });
});
