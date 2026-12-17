import { describe, expect, it } from 'vitest';
import { mayStoreInBackground, scheduleOfflineWarm, type OfflineWarmEnvironment } from './offlineWarm';

function setup(connection?: { saveData?: boolean; effectiveType?: string }) {
  const idle: (() => void)[] = [];
  const online: (() => void)[] = [];
  const newWorker: (() => void)[] = [];
  const sent: unknown[] = [];
  const environment: OfflineWarmEnvironment = {
    connection: () => connection,
    whenIdle: (task) => { idle.push(task); },
    onOnline: (task) => { online.push(task); },
    onNewWorker: (task) => { newWorker.push(task); },
  };
  scheduleOfflineWarm({ active: { postMessage: (message) => { sent.push(message); } } }, environment);
  const runIdle = () => { for (const task of idle.splice(0)) task(); };
  return { idle, online, newWorker, sent, runIdle };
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
      whenIdle: (task) => { task(); },
      onOnline: () => {},
      onNewWorker: () => {},
    };
    expect(() => { scheduleOfflineWarm({ active: { postMessage: () => { throw new Error('gone'); } } }, environment); }).not.toThrow();
    expect(() => { scheduleOfflineWarm({ active: null }, environment); }).not.toThrow();
  });
});
