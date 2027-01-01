/** The Python is started ahead once after an install, and only while nobody would notice. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { quietly, warmPythonWhenQuiet, type WarmDeps } from './warmPython';

let dataFolder = '';
beforeEach(() => { dataFolder = mkdtempSync(join(tmpdir(), 'warm-python-')); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); rmSync(dataFolder, { recursive: true, force: true }); });

function mac(at: Partial<WarmDeps> = {}) {
  const start = vi.fn(() => Promise.resolve(true));
  return { start, deps: { dataFolder, quietFor: () => 600, isLowPower: () => Promise.resolve(false), stamp: () => 'this install', start, ...at } };
}
const anHour = (): Promise<unknown> => vi.advanceTimersByTimeAsync(3_600_000);

it('starts once, and not again when the app is opened again', async () => {
  const { deps, start } = mac();
  warmPythonWhenQuiet(deps);
  expect(start).not.toHaveBeenCalled();
  await anHour();
  warmPythonWhenQuiet(deps);
  await anHour();
  expect(start).toHaveBeenCalledTimes(1);
});

it('starts again after an update', async () => {
  const { deps, start } = mac();
  warmPythonWhenQuiet(deps);
  await anHour();
  warmPythonWhenQuiet({ ...deps, stamp: () => 'the next install' });
  await anHour();
  expect(start).toHaveBeenCalledTimes(2);
});

it('waits while somebody is at the Mac, and while it saves power', async () => {
  let quiet = 0, saves = false;
  const { deps, start } = mac({ quietFor: () => quiet, isLowPower: () => Promise.resolve(saves) });
  warmPythonWhenQuiet(deps);
  await anHour();
  expect(start).not.toHaveBeenCalled();
  quiet = 600;
  saves = true;
  await anHour();
  expect(start).not.toHaveBeenCalled();
  saves = false;
  await anHour();
  expect(start).toHaveBeenCalledTimes(1);
});

it('leaves a Python that failed until the app is opened again', async () => {
  const { deps } = mac(), start = vi.fn(() => Promise.resolve(false));
  warmPythonWhenQuiet({ ...deps, start });
  await anHour();
  expect(start).toHaveBeenCalledTimes(1);
  warmPythonWhenQuiet({ ...deps, start });
  await anHour();
  expect(start).toHaveBeenCalledTimes(2);
});

it('keeps the lock around the quiet start', () => {
  const how = quietly({ command: '/usr/bin/sandbox-exec', args: ['-f', 'lock.sb', 'python'], env: {}, cwd: '/' });
  expect([how.command, ...how.args]).toEqual(['/usr/sbin/taskpolicy', '-b', '/usr/bin/sandbox-exec', '-f', 'lock.sb', 'python']);
});
