import * as processes from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRecord } from '@/lib/guards';
import { captureAppearance } from './appearanceCapture';
import { admitAppearance } from './appearanceAdmission';
import { exif, photo, prepend } from './fixtures.test-support';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, fork: vi.fn(actual.fork) };
});
const nativeFork = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).fork, nativeTimeout = global.setTimeout;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe('fixed offline renderer lifecycle', () => {
  it('captures native opaque oriented pixels and sanitizes remote/debug environment', async () => {
    vi.stubEnv('SELENIUM_REMOTE_URL', 'http://127.0.0.1:9/forbidden'); vi.stubEnv('PWDEBUG', '1'); vi.stubEnv('NODE_OPTIONS', '--inspect');
    const spawn = vi.spyOn(processes, 'fork');
    const b = prepend(photo(), exif(6)), result = await captureAppearance(b, true, admitAppearance(b, true));
    expect([result.width, result.height]).toEqual([11, 19]);
    expect(result.renderer.browser).toBe('pinned-chromium');
    expect(result.data.filter((_, i) => i % 4 === 3).every(v => v === 255)).toBe(true);
    const env = spawn.mock.calls[0]![2]!.env!;
    for (const key of ['SELENIUM_REMOTE_URL', 'PWDEBUG', 'NODE_OPTIONS', 'HTTPS_PROXY', 'PLAYWRIGHT_BROWSERS_PATH']) expect(env[key]).toBeUndefined();
  }, 60_000);
  it('terminates a genuinely stopped browser and both owned groups on watchdog expiry', async () => {
    let trigger: (() => void) | undefined, browserPid = 0, workerPid = 0;
    vi.spyOn(global, 'setTimeout').mockImplementation((callback, ms, ...args) => {
      if (ms === 45_000) trigger = () => callback(...args);
      return nativeTimeout(callback, ms, ...args);
    });
    vi.spyOn(processes, 'fork').mockImplementation((file, args, opts) => {
      const child = nativeFork(file, args, opts); workerPid = child.pid!;
      child.on('message', (m: unknown) => {
        if (isRecord(m) && m.kind === 'browser-ready' && typeof m.pid === 'number') {
          browserPid = m.pid; process.kill(browserPid, 'SIGSTOP'); trigger!();
        }
      });
      return child;
    });
    const b = photo();
    await expect(captureAppearance(b, true, admitAppearance(b, true))).rejects.toThrow('appearance-worker-failed-or-timeout');
    expect(browserPid).toBeGreaterThan(1); expect(workerPid).toBeGreaterThan(1);
    expect(() => process.kill(-browserPid, 0)).toThrow(); expect(() => process.kill(-workerPid, 0)).toThrow();
  }, 60_000);
  it('rejects browser-tolerated malformed entropy before launching a renderer', async () => {
    const spy = vi.spyOn(processes, 'fork'), original = photo(), bad = Buffer.concat([original.subarray(0, -20), original.subarray(-2)]);
    await expect(captureAppearance(bad, true, admitAppearance(original, true))).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
  it('kills a stopped browser when its supervising IPC connection disappears', async () => {
    const child = nativeFork(fileURLToPath(new URL('./appearanceWorker.mjs', import.meta.url)), [], {
      detached: true, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [],
    });
    const b = photo(); let pid = 0;
    const closed = new Promise<number | null>(resolve => child.once('exit', resolve));
    child.on('message', (m: unknown) => {
      if (isRecord(m) && m.kind === 'browser-ready' && typeof m.pid === 'number') {
        pid = m.pid; process.kill(pid, 'SIGSTOP'); child.disconnect();
      }
    });
    child.send({ bytes: b, width: 19, height: 11 });
    expect(await closed).toBe(1); expect(pid).toBeGreaterThan(1);
    await new Promise(resolve => nativeTimeout(resolve, 100));
    expect(() => process.kill(-pid, 0)).toThrow(); expect(() => process.kill(-child.pid!, 0)).toThrow();
  }, 60_000);
  it('proves a genuine browser false-positive does not bypass the admission guard', async () => {
    const bytes = prepend(photo(), exif(1), exif(1));
    const child = nativeFork(fileURLToPath(new URL('./appearanceWorker.mjs', import.meta.url)), [], {
      detached: true, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [],
    });
    let decoded = false;
    child.on('message', (m: unknown) => {
      if (isRecord(m) && m.kind === 'browser-ready') child.send('owned');
      else if (isRecord(m) && Buffer.isBuffer(m.pixels)) decoded = true;
    });
    const closed = new Promise<number | null>(resolve => child.once('exit', resolve));
    child.send({ bytes, width: 19, height: 11 });
    expect(await closed).toBe(0); expect(decoded).toBe(true);
    const spy = vi.spyOn(processes, 'fork'); spy.mockClear();
    await expect(captureAppearance(bytes, true, admitAppearance(photo(), true))).rejects.toThrow('duplicate-exif');
    expect(spy).not.toHaveBeenCalled();
  }, 60_000);
});
