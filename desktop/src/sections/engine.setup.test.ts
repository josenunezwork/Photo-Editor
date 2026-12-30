// The engine section's setup channels over fake fs/exec: `engine.startSandbox` runs exactly the fixed argv for
// what is installed (an existing colima profile, else Docker Desktop, else nothing), never names a new colima
// profile, and quit stops colima only when this app started it.

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const forked = vi.hoisted(() => ({ fork: vi.fn() }));
vi.mock('electron', () => ({ safeStorage: {}, utilityProcess: forked }));

import { DESKTOP_APP_ORIGIN, DESKTOP_CHANNELS, type DesktopPicturesInUse, type DesktopPicturesReport, type DesktopPictureService } from '../../../src/lib/platform/host/desktopBridgeContract';
import { dockerSockets, type EngineSetupDeps } from '../engineSetup';
import type { SectionContext } from '../ipcRouter';
import { bundledEngineEntry } from '../engineSupervisor';
import { createSection } from './engine';

const HOME = '/Users/dev';
const COLIMA = '/opt/homebrew/bin/colima';
const DOCKER = '/usr/local/bin/docker';
const OURS = nodePath.join(HOME, '.colima', 'gimpshop-image-agent');
const DEFAULT = nodePath.join(HOME, '.colima', 'default');

let userData: string;
let directories: Set<string>;
let executables: Set<string>;
let answering: Set<string>;
let calls: string[][];

function setupDeps(): EngineSetupDeps {
  return {
    home: HOME,
    userDataPath: userData,
    exists: path => dockerSockets(HOME).includes(path) && answering.has(path),
    isDirectory: async path => directories.has(path),
    isExecutable: async path => executables.has(path),
    canRunCli: async path => executables.has(path),
    readText: () => null,
    writeAtomic: async () => undefined,
    exec: async (file, args) => {
      if (file === DOCKER && args[2] === 'version') {
        if (!answering.has(args[1]!.replace('unix://', ''))) throw new Error('no answer');
        return '27.3.1\n';
      }
      if (file === DOCKER) return '';
      calls.push([file, ...args]);
      // `colima status` exits non-zero for a stopped profile.
      if (file === COLIMA && args[0] === 'status' && !answering.has(nodePath.join(args[2] === 'default' ? DEFAULT : OURS, 'docker.sock'))) throw new Error('exit 1');
      // A started colima answers on its own socket.
      if (file === COLIMA && args[0] === 'start') answering.add(nodePath.join(args[2] === undefined ? DEFAULT : OURS, 'docker.sock'));
      return '';
    },
    keys: { list: async () => [], get: async () => null },
    baseEnv: { HOME },
  };
}

function context(): SectionContext {
  return { getWindow: () => null, emit: () => undefined, userDataPath: userData, isPackaged: true, isSmoke: false };
}

function section() {
  const created = createSection(context(), { setup: setupDeps() });
  const handler = (channel: 'engine.setup' | 'engine.startSandbox') => created.handlers[channel] as unknown as (request: null) => Promise<unknown>;
  return { created, setup: handler('engine.setup'), startSandbox: handler('engine.startSandbox') };
}

beforeEach(() => {
  userData = mkdtempSync(nodePath.join(tmpdir(), 'engine-section-setup-'));
  directories = new Set();
  executables = new Set([DOCKER, COLIMA]);
  answering = new Set();
  calls = [];
});

afterEach(() => { rmSync(userData, { recursive: true, force: true }); });

describe('engine.startSandbox', () => {
  it('starts the gimpshop-image-agent profile when it exists', async () => {
    directories.add(OURS);
    directories.add(DEFAULT);
    const { startSandbox } = section();
    const reply = await startSandbox(null);
    expect(calls).toEqual([[COLIMA, 'status', '--profile', 'gimpshop-image-agent'], [COLIMA, 'start', '--profile', 'gimpshop-image-agent']]);
    expect(DESKTOP_CHANNELS['engine.startSandbox'].response(reply)).toEqual(reply);
    expect((reply as { sandbox: string }).sandbox).toBe('image-missing');
  });

  it('starts the default profile (plain `colima start`) when only it exists', async () => {
    directories.add(DEFAULT);
    await section().startSandbox(null);
    expect(calls).toEqual([[COLIMA, 'status'], [COLIMA, 'start']]);
  });

  it('opens Docker Desktop when there is no colima profile', async () => {
    directories.add('/Applications/Docker.app');
    await section().startSandbox(null);
    expect(calls).toEqual([['/usr/bin/open', '-b', 'com.docker.docker']]);
  });

  it('runs nothing when no runtime is installed, and never names a new colima profile', async () => {
    const reply = await section().startSandbox(null);
    expect(calls).toEqual([]);
    expect((reply as { sandbox: string }).sandbox).toBe('not-installed');
    // colima installed but no profile folder: still nothing (a new profile downloads a VM image).
    directories.add('/Applications/Docker.app');
    executables.delete(DOCKER);
    await section().startSandbox(null);
    expect(calls.some(call => call[0] === COLIMA)).toBe(false);
  });

  it('does nothing when a socket already answers', async () => {
    directories.add(OURS);
    answering.add(nodePath.join(OURS, 'docker.sock'));
    await section().startSandbox(null);
    expect(calls).toEqual([]);
  });

  it('never runs a colima found only on PATH', async () => {
    executables.delete(COLIMA);
    executables.add('/Users/dev/bin/colima');
    directories.add(OURS);
    await section().startSandbox(null);
    expect(calls).toEqual([]);
  });
});

describe('picturesInUse', () => {
  const TOKEN = 'ab'.repeat(32);
  const agy = nodePath.join(HOME, '.local', 'bin', 'agy');
  const report = (uses: readonly DesktopPictureService[], holds = uses): DesktopPicturesReport => ({ uses, holds });

  /** A section with a started fake engine; `say` prints its pairing line, `answer` is what it reports when asked. */
  function started(preferences: object, keys: Record<string, string> = {}, version: () => Promise<string> = async () => '1.6.4\n') {
    const entry = bundledEngineEntry(userData);
    mkdirSync(nodePath.dirname(entry), { recursive: true });
    writeFileSync(entry, '');
    executables.add('/opt/homebrew/bin/claude').add(agy);
    const children = [] as (EventEmitter & { stdout: EventEmitter })[];
    forked.fork.mockClear().mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { pid: process.pid, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(() => true),
        postMessage: ({ ask: question, id }: { ask: string; id: number }) => { void askPictures(question).then(pictures => { child.emit('message', { answer: question, id, pictures }); }); } });
      children.push(child);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });
    const files = new Map([['engine-preferences.json', JSON.stringify(preferences)]]);
    const askPictures = vi.fn<(question: string) => Promise<DesktopPicturesInUse>>(async () => report([]));
    // Never the real port: an app that is open on this Mac holds it.
    const created = createSection(context(), { isListening: async () => false, setup: { ...setupDeps(), resourcesPath: userData, isNative: async () => true,
      exec: async (file, args) => (file === agy && args[0] === '--version' ? version() : ''),
      keys: { list: async () => Object.keys(keys) as never, get: async provider => keys[provider] ?? null },
      readText: path => files.get(nodePath.basename(path)) ?? null, writeAtomic: async (path, text) => { files.set(nodePath.basename(path), text); } } });
    const ask = async (channel: 'engine.setup' | 'engine.start' | 'engine.stop' | 'engine.configure', request: unknown = null) =>
      DESKTOP_CHANNELS[channel].response(await (created.handlers[channel] as unknown as (request: unknown) => Promise<unknown>)(request)) as unknown as { picturesInUse: unknown };
    const inUse = async () => (await ask('engine.setup')).picturesInUse;
    return { ask, inUse, askPictures, child: () => children.at(-1)!, say: () => { children.at(-1)!.stdout.emit('data', `Open the editor connected to it: ${DESKTOP_APP_ORIGIN}/#engine=${TOKEN}\n`); } };
  }
  const NONE = { openai: false, gemini: false };

  it('is what the running engine answers, before and after a save, and nothing when no engine runs', async () => {
    const f = started({ planner: 'claude-cli', keyUse: NONE, pictures: 'agy' });
    expect(await f.inUse()).toBeNull();
    expect(f.askPictures).not.toHaveBeenCalled();
    await f.ask('engine.start');
    // Not up yet, so it has decided nothing.
    expect(await f.inUse()).toBe('checking');
    f.say();
    for (const answer of ['checking', report(['agy']), 'unknown'] as const) {
      f.askPictures.mockResolvedValue(answer);
      expect(await f.inUse()).toEqual(answer);
    }
    expect(f.askPictures).toHaveBeenLastCalledWith('pictures-in-use');
    f.askPictures.mockResolvedValue(report([], ['agy']));
    expect(await f.ask('engine.configure', { pictures: 'none' })).toMatchObject({ picturesInUse: report([], ['agy']), pictures: { chosen: 'none', saved: 'none' } });
    f.child().emit('exit', 0);
    await vi.waitFor(async () => { expect(await f.inUse()).toBeNull(); });
  });

  it('an agy too slow for the shell is still what the engine says it is', async () => {
    const f = started({ planner: 'claude-cli', keyUse: NONE, pictures: 'agy' }, {}, async () => { throw new Error('timeout'); });
    await f.ask('engine.start'); f.say();
    f.askPictures.mockResolvedValue(report(['agy']));
    expect(await f.inUse()).toEqual(report(['agy']));
  });

  it('names keys the engine found by itself, which this app never gave it, also after Off was saved', async () => {
    const f = started({ planner: 'claude-cli', keyUse: NONE });
    await f.ask('engine.start'); f.say();
    f.askPictures.mockResolvedValue(report(['gemini', 'openai']));
    expect(await f.ask('engine.setup')).toMatchObject({ picturesInUse: report(['gemini', 'openai']), keysInUse: [] });
    expect(await f.ask('engine.configure', { pictures: 'none' })).toMatchObject({ picturesInUse: report(['gemini', 'openai']) });
  });

  it('while the engine finishes its last work, keeps its last answer; a new start forgets it', async () => {
    const f = started({ planner: 'claude-cli', keyUse: { openai: false, gemini: true }, pictures: 'gemini' }, { gemini: 'synthetic-invalid-gemini' });
    await f.ask('engine.start'); f.say();
    f.askPictures.mockResolvedValue(report(['gemini']));
    await f.inUse();
    await f.ask('engine.stop');
    // Finishing its last work, it is not asked any more.
    f.askPictures.mockClear();
    expect(await f.inUse()).toEqual(report(['gemini']));
    expect(f.askPictures).not.toHaveBeenCalled();
    f.child().emit('exit', 0);
    await vi.waitFor(async () => { expect(await f.inUse()).toBeNull(); });
    await f.ask('engine.start'); f.say();
    // An engine that ends while it is asked is not running any more, whatever it answered.
    f.askPictures.mockImplementation(async () => { f.child().emit('exit', 0); return report(['gemini']); });
    expect(await f.inUse()).toBeNull();
    await f.ask('engine.start');
    expect(await f.inUse()).toBe('checking');
  });

  it('never answers from the saved choice, the keys it handed over or its own look at agy', async () => {
    const key = { openai: 'synthetic-invalid-openai', gemini: 'synthetic-invalid-gemini' };
    const answers = [report([]), report(['agy']), report(['openai']), report(['gemini', 'openai']), 'checking', 'unknown'] as const;
    for (const pictures of ['none', 'agy', 'gemini', 'openai', undefined]) {
      const f = started({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, ...(pictures === undefined ? {} : { pictures }) }, key);
      await f.ask('engine.start'); f.say();
      for (const answer of answers) {
        f.askPictures.mockResolvedValue(answer);
        expect(await f.inUse(), `${String(pictures)} / ${JSON.stringify(answer)}`).toEqual(answer);
      }
      f.child().emit('exit', 0);
      await vi.waitFor(async () => { expect(await f.inUse()).toBeNull(); });
    }
  });
});

describe('keysInUse', () => {
  it('[R1-2] names the key the running engine was started with, after it was switched off and forgotten too', async () => {
    const entry = bundledEngineEntry(userData);
    mkdirSync(nodePath.dirname(entry), { recursive: true });
    writeFileSync(entry, '');
    // This test process stands in for the engine: the supervisor only looks up its start time.
    const child = Object.assign(new EventEmitter(), { pid: process.pid, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(() => true) });
    forked.fork.mockClear().mockImplementation(() => { queueMicrotask(() => child.emit('spawn')); return child; });
    let preferences = JSON.stringify({ planner: 'openai', keyUse: { openai: true, gemini: false }, pictures: 'none' });
    const stored = new Map([['openai', 'synthetic-invalid-openai']]);
    const created = createSection(context(), { isListening: async () => false, setup: { ...setupDeps(), resourcesPath: userData,
      readText: path => (path.endsWith('engine-preferences.json') ? preferences : null),
      keys: { list: async () => [...stored.keys()] as never, get: async provider => stored.get(provider) ?? null } } });
    const ask = async (channel: 'engine.setup' | 'engine.start') => DESKTOP_CHANNELS[channel].response(await (created.handlers[channel] as unknown as (request: null) => Promise<unknown>)(null));
    expect(await ask('engine.setup')).toMatchObject({ keysInUse: [] });
    await ask('engine.start');
    expect(forked.fork).toHaveBeenCalledTimes(1);
    preferences = JSON.stringify({ planner: 'openai', keyUse: { openai: false, gemini: false }, pictures: 'none' });
    stored.clear();
    const held = await ask('engine.setup');
    expect(held).toMatchObject({ keysInUse: ['openai'], keyUse: { openai: false } });
    expect(JSON.stringify(held)).not.toContain('synthetic-invalid');
    child.emit('exit', 0);
    await vi.waitFor(async () => { expect(await ask('engine.setup')).toMatchObject({ keysInUse: [] }); });
  });
});

describe('quit', () => {
  it('stops colima after the engine drained, only when this app started it', async () => {
    directories.add(OURS);
    const started = section();
    await started.startSandbox(null);
    await started.created.stop?.();
    expect(calls).toEqual([[COLIMA, 'status', '--profile', 'gimpshop-image-agent'], [COLIMA, 'start', '--profile', 'gimpshop-image-agent'], [COLIMA, 'stop', '--profile', 'gimpshop-image-agent']]);

    // Running before we were asked: never stopped.
    calls = [];
    const already = section();
    await already.startSandbox(null);
    await already.created.stop?.();
    expect(calls).toEqual([]);

    // Never asked to start: never stopped.
    answering.clear();
    const idle = section();
    await idle.setup(null);
    await idle.created.stop?.();
    expect(calls).toEqual([]);
  });
});
