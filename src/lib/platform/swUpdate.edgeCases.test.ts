import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  markServiceWorkerUpdateReady,
  registerServiceWorkerUpdateReload,
  requestServiceWorkerUpdateReload,
  scheduleServiceWorkerUpdateChecks,
  useServiceWorkerUpdateStore,
  watchForServiceWorkerUpdate,
  type ObservableServiceWorker,
  type ObservableServiceWorkerContainer,
  type ObservableServiceWorkerRegistration,
} from './swUpdate';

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
    for (const listener of [...this.listeners]) listener();
  }
}

class MockRegistration implements ObservableServiceWorkerRegistration {
  installing: MockWorker | null = null;
  waiting: MockWorker | null = null;
  private readonly listeners: Array<() => void> = [];

  addEventListener(_type: 'updatefound', listener: () => void): void {
    this.listeners.push(listener);
  }

  fireUpdateFound(worker: MockWorker): void {
    this.installing = worker;
    for (const listener of [...this.listeners]) listener();
  }
}

class MockContainer implements ObservableServiceWorkerContainer {
  controller: unknown;
  private readonly listeners: Array<() => void> = [];

  constructor(controller: unknown) {
    this.controller = controller;
  }

  addEventListener(_type: 'controllerchange', listener: () => void): void {
    this.listeners.push(listener);
  }

  fireControllerChange(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

class MockTarget<T extends string> {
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
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
}

afterEach(() => {
  useServiceWorkerUpdateStore.setState({
    updateReady: false,
    noticeDismissed: false,
    reloading: false,
    reload: () => {},
  });
});

describe('swUpdate edge cases', () => {
  it('unregistering an older guarded reload handler does not clear a newer replacement handler', () => {
    const rawReload = vi.fn();
    const firstHandler = vi.fn();
    const secondHandler = vi.fn();
    markServiceWorkerUpdateReady(rawReload);

    const unregisterFirst = registerServiceWorkerUpdateReload(firstHandler);
    const unregisterSecond = registerServiceWorkerUpdateReload(secondHandler);

    // Late cleanup from an older mount must leave the newer handler active.
    unregisterFirst();
    requestServiceWorkerUpdateReload();
    expect(secondHandler).toHaveBeenCalledTimes(1);
    expect(firstHandler).not.toHaveBeenCalled();
    expect(rawReload).not.toHaveBeenCalled();

    unregisterSecond();
    requestServiceWorkerUpdateReload();
    expect(rawReload).toHaveBeenCalledTimes(1);
  });

  it('swallows synchronous throws from registration.update() and still checks after the throttle window', () => {
    const visibilityTarget = new MockTarget<'visibilitychange'>();
    const onlineTarget = new MockTarget<'online'>();
    let now = 0;
    const update = vi.fn(() => {
      throw new Error('retiring registration');
    });

    const stop = scheduleServiceWorkerUpdateChecks(
      { update },
      {
        minIntervalMs: 1_000,
        now: () => now,
        isOnline: () => true,
        visibilityState: () => 'visible',
        visibilityTarget,
        onlineTarget,
      },
    );

    expect(() => visibilityTarget.fire('visibilitychange')).not.toThrow();
    expect(update).toHaveBeenCalledTimes(1);

    now = 999;
    expect(() => onlineTarget.fire('online')).not.toThrow();
    expect(update).toHaveBeenCalledTimes(1);

    now = 1_000;
    expect(() => onlineTarget.fire('online')).not.toThrow();
    expect(update).toHaveBeenCalledTimes(2);

    stop();
  });

  it('does not trigger a spurious reload on controllerchange after a cancelled beforeunload guard resets', async () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const reload = vi.fn();
    let requestReload = null as (() => void) | null;

    watchForServiceWorkerUpdate(registration, (r) => { requestReload = r; }, { container, reload });

    const worker = new MockWorker();
    registration.fireUpdateFound(worker);
    worker.transitionTo('installed');

    requestReload?.();
    expect(reload).toHaveBeenCalledTimes(1);

    // After the turn settles (page survived a cancelled beforeunload), an unrelated
    // controllerchange from another tab must NOT auto-reload this tab.
    await new Promise((resolve) => setTimeout(resolve, 0));
    container.fireControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores a worker that transitions directly to redundant without ever becoming ready', () => {
    const registration = new MockRegistration();
    const container = new MockContainer({ scriptURL: 'sw.js' });
    const onUpdateReady = vi.fn();

    watchForServiceWorkerUpdate(registration, onUpdateReady, { container, reload: () => {} });

    const worker = new MockWorker('installing');
    registration.fireUpdateFound(worker);
    worker.transitionTo('redundant');

    expect(onUpdateReady).not.toHaveBeenCalled();
  });
});
