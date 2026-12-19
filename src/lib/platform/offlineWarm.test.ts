import { afterEach, describe, expect, it, vi } from 'vitest';
import { mayStoreInBackground, scheduleOfflineWarm, type OfflineWarmEnvironment } from './offlineWarm';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function setup(connection?: { saveData?: boolean; effectiveType?: string }, initialOnline = true) {
  let isOnline = initialOnline;
  const idle: (() => void)[] = [];
  const online: (() => void)[] = [];
  const newWorker: (() => void)[] = [];
  const sent: unknown[] = [];
  const environment: OfflineWarmEnvironment = {
    connection: () => connection,
    online: () => isOnline,
    whenIdle: (task) => { idle.push(task); },
    onOnline: (task) => { online.push(task); },
    onNewWorker: (task) => { newWorker.push(task); },
  };
  scheduleOfflineWarm({ active: { postMessage: (message) => { sent.push(message); } } }, environment);
  const runIdle = () => { for (const task of idle.splice(0)) task(); };
  const setOnline = (value: boolean) => { isOnline = value; };
  return { idle, online, newWorker, sent, runIdle, setOnline };
}

describe('scheduleOfflineWarm', () => {
  it('asks the worker only once the page is idle', () => {
    const page = setup();
    expect(page.sent).toEqual([]);
    page.runIdle();
    expect(page.sent).toEqual([{ type: 'GIMPSHOP_WARM' }]);
  });

  it('asks again when the browser comes back online and when a new build takes over, never twice at once', () => {
    const page = setup();
    page.runIdle();
    page.online[0]();
    page.online[0]();
    page.newWorker[0]();
    expect(page.idle).toHaveLength(1);
    page.runIdle();
    expect(page.sent).toHaveLength(2);
  });

  it.each([
    ['data saver', { saveData: true }],
    ['a 2G link', { effectiveType: '2g' }],
    ['a slow 2G link', { effectiveType: 'slow-2g' }],
  ])('downloads nothing under %s', (_name, connection) => {
    const page = setup(connection);
    page.runIdle();
    expect(page.sent).toEqual([]);
  });

  it('downloads on an ordinary link, or where the browser does not say', () => {
    expect(mayStoreInBackground(undefined)).toBe(true);
    expect(mayStoreInBackground({ effectiveType: '4g', saveData: false })).toBe(true);
    expect(mayStoreInBackground({ effectiveType: '3g' })).toBe(true);
  });

  it('survives a worker that refuses the message', () => {
    const environment: OfflineWarmEnvironment = {
      connection: () => undefined,
      online: () => true,
      whenIdle: (task) => { task(); },
      onOnline: () => {},
      onNewWorker: () => {},
    };
    expect(() => { scheduleOfflineWarm({ active: { postMessage: () => { throw new Error('gone'); } } }, environment); }).not.toThrow();
    expect(() => { scheduleOfflineWarm({ active: null }, environment); }).not.toThrow();
  });

  it('sends no warm message while offline and warms once online fires', () => {
    const page = setup(undefined, false);
    expect(page.idle).toEqual([]);
    page.runIdle();
    expect(page.sent).toEqual([]);
    page.setOnline(true);
    page.online[0]();
    expect(page.idle).toHaveLength(1);
    page.runIdle();
    expect(page.sent).toEqual([{ type: 'GIMPSHOP_WARM' }]);
  });

  it('cancels warming when connectivity drops before idle completes', () => {
    const page = setup(undefined, true);
    expect(page.idle).toHaveLength(1);
    page.setOnline(false);
    page.runIdle();
    expect(page.sent).toEqual([]);
    page.setOnline(true);
    page.online[0]();
    page.runIdle();
    expect(page.sent).toEqual([{ type: 'GIMPSHOP_WARM' }]);
  });

  it('respects navigator.onLine in the default browser environment until window online fires', async () => {
    vi.useFakeTimers();
    let onLine = false;
    const onlineListeners: (() => void)[] = [];
    vi.stubGlobal('navigator', {
      get onLine() { return onLine; },
      serviceWorker: { addEventListener: vi.fn() },
    });
    vi.stubGlobal('window', {
      addEventListener: (type: string, listener: () => void) => { if (type === 'online') onlineListeners.push(listener); },
    });
    const postMessage = vi.fn();
    scheduleOfflineWarm({ active: { postMessage } });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(postMessage).not.toHaveBeenCalled();

    onLine = true;
    for (const listener of onlineListeners) listener();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(postMessage).toHaveBeenCalledWith({ type: 'GIMPSHOP_WARM' });
  });
});
