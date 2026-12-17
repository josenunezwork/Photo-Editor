// The engine supervisor's bundled mode, with a fake `fork`, a fake resources folder and a temp `userData`.
// What matters: desktop.json still wins (repo mode as before), the bundled engine gets an allowlisted
// environment with no provider key, stop is one `kill()` and nothing more, and a reused PID is never signalled.

import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BUNDLED_ENV_KEYS,
  bundledEngineEntry,
  createEngineSupervisor,
  ENGINE_SERVICE_NAME,
  enginePath,
  readEngineConfig,
  resolveEngineLaunch,
  runBundledEngineSmoke,
  type ChildLike,
  type EngineStatus,
  type ForkedChildLike,
  type ForkOptionsLike,
  type SpawnOptionsLike,
} from './engineSupervisor';

const TOKEN = 'cd34'.repeat(16);
const PAIR_LINE = `Open the editor connected to it: gimpshop://app/#engine=${TOKEN}`;
const STARTED = 'Fri Dec 11 22:00:00 2026';
const BASE_ENV = {
  HOME: '/Users/dev',
  USER: 'dev',
  LOGNAME: 'dev',
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  TMPDIR: '/var/folders/xy/T/',
  PATH: '/Users/dev/shell/bin:/usr/bin',
  SHELL: '/bin/zsh',
  OPENAI_API_KEY: 'sk-not-a-real-key',
  GEMINI_API_KEY: 'not-a-real-gemini-key',
  GOOGLE_API_KEY: 'not-a-real-google-key',
  GIMPSHOP_ENGINE_SETTINGS: '/Users/dev/.config/gimpshop/engine.json',
  ELECTRON_RUN_AS_NODE: '1',
  NODE_OPTIONS: '--require /tmp/x.js',
};

class FakeFork extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  kills = 0;
  constructor(readonly pid: number) { super(); }
  kill(): boolean { this.kills += 1; return true; }
  print(line: string) { this.stdout.emit('data', Buffer.from(`${line}\n`)); }
}

class FakeSpawned extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  constructor(readonly pid: number) { super(); }
}

let root: string;
let userData: string;
let resources: string;
let repo: string;
let node: string;

function writeBundle() {
  const entry = bundledEngineEntry(resources);
  mkdirSync(nodePath.dirname(entry), { recursive: true });
  writeFileSync(entry, '');
}

function writeRepoConfig() {
  mkdirSync(nodePath.join(repo, 'scripts'), { recursive: true });
  mkdirSync(nodePath.join(repo, 'node_modules', '.bin'), { recursive: true });
  mkdirSync(nodePath.dirname(node), { recursive: true });
  writeFileSync(nodePath.join(repo, 'scripts', 'engine-launch.mjs'), '');
  writeFileSync(nodePath.join(repo, 'node_modules', '.bin', 'vite-node'), '');
  writeFileSync(node, '');
  writeFileSync(nodePath.join(userData, 'desktop.json'), JSON.stringify({ engineRepo: repo, nodePath: node }));
}

function harness(options: { times?: Map<number, string | null> } = {}) {
  const forks: Array<{ entry: string; args: readonly string[]; options: ForkOptionsLike; child: FakeFork }> = [];
  const spawned: Array<{ command: string; args: readonly string[]; options: SpawnOptionsLike; child: FakeSpawned }> = [];
  const signals: Array<{ pid: number; signal: string | number }> = [];
  const events: EngineStatus[] = [];
  const times = options.times ?? new Map<number, string | null>();
  let nextPid = 5151;
  const supervisor = createEngineSupervisor({
    userDataPath: userData,
    resourcesPath: resources,
    fork: async (entry, args, forkOptions) => {
      const child = new FakeFork(nextPid++);
      times.set(child.pid, STARTED);
      forks.push({ entry, args, options: forkOptions, child });
      return child as unknown as ForkedChildLike;
    },
    spawn: (command, args, spawnOptions) => {
      const child = new FakeSpawned(nextPid++);
      times.set(child.pid, STARTED);
      spawned.push({ command, args, options: spawnOptions, child });
      return child as unknown as ChildLike;
    },
    isListening: async () => false,
    kill: (pid, signal) => { signals.push({ pid, signal }); },
    startTimeOf: async pid => times.get(pid) ?? null,
    onChange: status => events.push(status),
    baseEnv: BASE_ENV,
    pollMs: 5,
  });
  return { supervisor, forks, spawned, signals, events, times };
}

const pidFile = () => nodePath.join(userData, 'engine.pid');
const logText = () => readFileSync(nodePath.join(userData, 'logs', 'engine.log'), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => {
  root = mkdtempSync(nodePath.join(tmpdir(), 'engine-bundled-'));
  userData = nodePath.join(root, 'userData');
  resources = nodePath.join(root, 'Resources');
  repo = nodePath.join(root, 'repo');
  node = nodePath.join(root, 'node', 'bin', 'node');
  mkdirSync(userData, { recursive: true });
  mkdirSync(resources, { recursive: true });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('choosing the engine', () => {
  it('(a) forks the bundled engine with only the origin argument and an allowlisted environment', async () => {
    writeBundle();
    const h = harness();
    expect(h.supervisor.status().state).toBe('stopped');
    expect((await h.supervisor.start()).state).toBe('starting');
    expect(h.spawned).toHaveLength(0);
    expect(h.forks).toHaveLength(1);
    const [call] = h.forks;
    expect(call!.entry).toBe(nodePath.join(resources, 'engine', 'scripts', 'generalImageWorker', 'engine.mjs'));
    expect(call!.args).toEqual(['--origin', 'gimpshop://app']);
    expect(call!.options.stdio).toBe('pipe');
    expect(call!.options.serviceName).toBe(ENGINE_SERVICE_NAME);
    const env = call!.options.env;
    expect(Object.keys(env).sort()).toEqual([...BUNDLED_ENV_KEYS, 'PATH', 'GIMPSHOP_ENGINE_SETTINGS'].sort());
    for (const key of BUNDLED_ENV_KEYS) expect(env[key]).toBe(BASE_ENV[key]);
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin');
    expect(env.GIMPSHOP_ENGINE_SETTINGS).toBe(nodePath.join(userData, 'engine-settings.json'));
    for (const key of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'SHELL']) {
      expect(env[key]).toBeUndefined();
    }

    call!.child.print(PAIR_LINE);
    expect(h.supervisor.status().state).toBe('running');
    expect(h.supervisor.pairing()).toBe(TOKEN);
    await tick();
    const record = JSON.parse(readFileSync(pidFile(), 'utf8')) as Record<string, unknown>;
    expect(record).toEqual({ pid: call!.child.pid, pgid: call!.child.pid, startedAt: STARTED, mode: 'bundled' });
    expect(readFileSync(pidFile(), 'utf8')).not.toContain(TOKEN);
    expect(logText()).not.toContain(TOKEN);
    expect(logText()).toContain('state running');
    // A second click while running forks nothing.
    expect((await h.supervisor.start()).state).toBe('running');
    expect(h.forks).toHaveLength(1);
  });

  it('(b) desktop.json wins: the repo-mode spawn exactly as before, never a fork', async () => {
    writeBundle();
    writeRepoConfig();
    const h = harness();
    expect(resolveEngineLaunch(userData, resources)?.mode).toBe('repo');
    expect((await h.supervisor.start()).state).toBe('starting');
    expect(h.forks).toHaveLength(0);
    const [call] = h.spawned;
    expect(call!.command).toBe(node);
    expect(call!.args).toEqual([nodePath.join(repo, 'scripts', 'engine-launch.mjs'), '--origin', 'gimpshop://app']);
    expect(call!.options).toEqual({
      cwd: repo,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...Object.fromEntries(Object.entries(BASE_ENV).filter(([key]) => key !== 'PATH' && !key.startsWith('ELECTRON_'))), PATH: enginePath(readEngineConfig(userData)!) },
    });
    await tick();
    // The PID file keeps main's shape in repo mode: no `mode` field.
    expect(JSON.parse(readFileSync(pidFile(), 'utf8'))).toEqual({ pid: call!.child.pid, pgid: call!.child.pid, startedAt: STARTED });
    await h.supervisor.stop();
    expect(h.signals).toEqual([{ pid: -call!.child.pid, signal: 'SIGTERM' }]);
  });

  it('(b) an invalid desktop.json falls back to the bundled engine', async () => {
    writeBundle();
    writeFileSync(nodePath.join(userData, 'desktop.json'), '{');
    expect(resolveEngineLaunch(userData, resources)?.mode).toBe('bundled');
  });

  it('(c) with neither desktop.json nor a bundle, the state is not-configured and nothing starts', async () => {
    const h = harness();
    expect(h.supervisor.status().state).toBe('not-configured');
    expect((await h.supervisor.start()).state).toBe('not-configured');
    expect(h.forks).toHaveLength(0);
    expect(h.spawned).toHaveLength(0);
    expect(resolveEngineLaunch(userData, undefined)).toBeNull();
  });

  it('refuses a held-out resources path', () => {
    resources = nodePath.join(root, 'holdout', 'Resources');
    writeBundle();
    expect(resolveEngineLaunch(userData, resources)).toBeNull();
  });
});

describe('stopping the bundled engine', () => {
  it('(d) sends one kill() and nothing more, drains, then stops on exit', async () => {
    writeBundle();
    const h = harness();
    await h.supervisor.start();
    const { child } = h.forks[0]!;
    child.print(PAIR_LINE);
    await tick();
    expect((await h.supervisor.stop()).state).toBe('draining');
    // A click, then quit: the second stop sends nothing.
    expect((await h.supervisor.stop()).state).toBe('draining');
    expect(child.kills).toBe(1);
    expect(h.signals).toEqual([]);
    expect(h.supervisor.pairing()).toBeNull();
    const exited = h.supervisor.waitForExit(1000);
    child.emit('exit', 0, null);
    expect(await exited).toBe(true);
    expect(h.supervisor.status().state).toBe('stopped');
    expect(child.kills).toBe(1);
    expect(existsSync(pidFile())).toBe(false);
    expect(h.events.map(event => event.state)).toEqual(['starting', 'running', 'draining', 'stopped']);
    expect(logText()).toContain('sent SIGTERM to the engine');
  });

  it('applies a stop clicked while the fork is still under way once the engine has a pid', async () => {
    writeBundle();
    const h = harness();
    const starting = h.supervisor.start();
    await h.supervisor.stop();
    await starting;
    expect(h.forks[0]!.child.kills).toBe(1);
    expect(h.supervisor.status().state).toBe('draining');
  });

  it('(e) never signals when the recorded start time differs', async () => {
    writeBundle();
    const h = harness();
    await h.supervisor.start();
    const { child } = h.forks[0]!;
    await tick();
    h.times.set(child.pid, 'Sat Dec 12 09:00:00 2026');
    await h.supervisor.stop();
    expect(child.kills).toBe(0);
    expect(h.signals).toEqual([]);
  });

  it('(e) a bundled PID record from an earlier session with another start time is forgotten without a signal', async () => {
    writeBundle();
    writeFileSync(pidFile(), JSON.stringify({ pid: 880, pgid: 880, startedAt: STARTED, mode: 'bundled' }));
    const h = harness({ times: new Map([[880, 'Mon Jan  1 00:00:00 2024']]) });
    expect((await h.supervisor.stop()).state).toBe('stopped');
    expect(h.signals).toEqual([]);
    expect(existsSync(pidFile())).toBe(false);
  });

  it('a live bundled PID record from an earlier session gets one SIGTERM to its own pid, not a group', async () => {
    writeBundle();
    const times = new Map<number, string | null>([[881, STARTED]]);
    writeFileSync(pidFile(), JSON.stringify({ pid: 881, pgid: 881, startedAt: STARTED, mode: 'bundled' }));
    const h = harness({ times });
    expect((await h.supervisor.restore(false)).state).toBe('draining');
    await h.supervisor.stop();
    await h.supervisor.stop();
    expect(h.signals).toEqual([{ pid: 881, signal: 'SIGTERM' }]);
    times.set(881, null);
    await tick();
    await tick();
    expect(h.supervisor.status().state).toBe('stopped');
  });

  it("reads main's PID record shape unchanged: a group SIGTERM, as before", async () => {
    writeBundle();
    const times = new Map<number, string | null>([[882, STARTED]]);
    writeFileSync(pidFile(), `${JSON.stringify({ pid: 882, pgid: 882, startedAt: STARTED })}\n`);
    const h = harness({ times });
    expect((await h.supervisor.restore(false)).state).toBe('draining');
    await h.supervisor.stop();
    expect(h.signals).toEqual([{ pid: -882, signal: 'SIGTERM' }]);
  });
});

describe('bundled smoke', () => {
  it('passes on the PASS line, then kills once and waits for the exit', async () => {
    const child = new FakeFork(6000);
    const calls: Array<{ entry: string; args: readonly string[]; options: ForkOptionsLike }> = [];
    child.kill = function kill(this: FakeFork) { this.kills += 1; setTimeout(() => this.emit('exit', 0), 5); return true; };
    const result = runBundledEngineSmoke({
      entry: '/R/engine/scripts/generalImageWorker/engine.mjs',
      userDataPath: userData,
      baseEnv: BASE_ENV,
      fork: async (entry, args, options) => { calls.push({ entry, args, options }); return child as unknown as ForkedChildLike; },
    });
    await tick();
    child.print('PASS: engine smoke — discovery, pairing, planning.');
    expect(await result).toBe(true);
    expect(calls[0]!.args).toEqual(['--smoke']);
    expect(calls[0]!.options.env.OPENAI_API_KEY).toBeUndefined();
    expect(child.kills).toBe(1);
  });

  it('fails on a FAIL exit and on the time cap', async () => {
    const failing = new FakeFork(6001);
    const failed = runBundledEngineSmoke({ entry: '/e', userDataPath: userData, fork: async () => failing as unknown as ForkedChildLike });
    await tick();
    failing.print('FAIL: engine smoke. The local replay workflow did not complete.');
    failing.emit('exit', 1);
    expect(await failed).toBe(false);
    expect(failing.kills).toBe(0);

    const silent = new FakeFork(6002);
    silent.kill = function kill(this: FakeFork) { this.kills += 1; setTimeout(() => this.emit('exit', null), 5); return true; };
    expect(await runBundledEngineSmoke({ entry: '/e', userDataPath: userData, timeoutMs: 30, fork: async () => silent as unknown as ForkedChildLike })).toBe(false);
    expect(silent.kills).toBe(1);
  });
});
