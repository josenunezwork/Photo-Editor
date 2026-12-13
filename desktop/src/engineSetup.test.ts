// engineSetup.ts over fake fs, exec and key store: sandbox states and socket order, the planner default
// (a signed-in CLI, never a key provider), key switches off by default, the settings file (exact keys, no key value), and which
// key variables reach the bundled engine's environment. No Docker, colima, CLI or real key is touched.

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DESKTOP_CHANNELS } from '../../src/lib/platform/host/desktopBridgeContract';
import {
  configureEngine,
  DEFAULT_PREFERENCES,
  dockerSockets,
  ENGINE_PREFERENCES_FILE,
  ENGINE_SETTINGS_FILE,
  engineSetup,
  prepareBundledStart,
  readPreferences,
  type EngineSetupDeps,
} from './engineSetup';
import { bundledEngineEntry, createEngineSupervisor, type ForkedChildLike, type ForkOptionsLike } from './engineSupervisor';

const HOME = '/Users/dev';
const FAKE_OPENAI = 'sk-fake-openai-key-0123456789abcdef';
const FAKE_GEMINI = 'fake-gemini-key-0123456789abcdef';
const DOCKER = '/opt/homebrew/bin/docker';
const SOCKETS = dockerSockets(HOME);

interface World {
  executables: Set<string>;
  directories: Set<string>;
  files: Map<string, string>;
  /** Sockets that exist on disk, and those that answer `docker version`. */
  sockets: Set<string>;
  answering: Set<string>;
  images: string;
  stored: Map<string, string>;
  calls: Array<{ file: string; args: readonly string[] }>;
  writes: Map<string, string>;
  /** CLI ids whose offline sign-in status says yes (the Accounts probe). */
  signedIn: Set<string>;
}

let userData: string;
let resources: string;
let world: World;

function newWorld(): World {
  return { executables: new Set(), directories: new Set(), files: new Map(), sockets: new Set(), answering: new Set(), images: '', stored: new Map(), calls: [], writes: new Map(), signedIn: new Set() };
}

function deps(): EngineSetupDeps {
  return {
    home: HOME,
    userDataPath: userData,
    resourcesPath: resources,
    exists: path => world.sockets.has(path) || world.files.has(path) || world.executables.has(path),
    isDirectory: async path => world.directories.has(path),
    isExecutable: async path => world.executables.has(path),
    readText: path => world.writes.get(path) ?? world.files.get(path) ?? null,
    writeAtomic: async (path, text) => { world.writes.set(path, text); },
    exec: async (file, args) => {
      world.calls.push({ file, args });
      const host = args[1]?.replace(/^unix:\/\//u, '') ?? '';
      if (file.endsWith('/docker') && args[2] === 'version') {
        if (!world.answering.has(host)) throw new Error('no answer');
        return '27.3.1\n';
      }
      if (file.endsWith('/docker') && args[2] === 'image') return world.images;
      return '';
    },
    keys: {
      list: async () => (['openai', 'gemini'] as const).filter(provider => world.stored.has(provider)),
      get: async provider => world.stored.get(provider) ?? null,
    },
    cliSignIns: async () => ({
      clis: (['claude', 'codex', 'gemini', 'agy'] as const).map(id => ({
        id, installed: [...world.executables].some(path => path.endsWith(`/${id}`)), signedIn: world.signedIn.has(id) ? 'yes' as const : 'unknown' as const,
      })),
    }),
    baseEnv: { HOME, USER: 'dev', OPENAI_API_KEY: 'sk-inherited-never', PATH: '/Users/dev/bin' },
  };
}

function bundle(): void {
  const entry = bundledEngineEntry(resources);
  world.files.set(entry, '');
}

beforeEach(() => {
  userData = mkdtempSync(nodePath.join(tmpdir(), 'engine-setup-'));
  resources = nodePath.join(userData, 'Resources');
  world = newWorld();
  bundle();
});

afterEach(() => { rmSync(userData, { recursive: true, force: true }); });

describe('sandbox state', () => {
  it('ready: a socket answers and a worker image is present', async () => {
    world.executables.add(DOCKER);
    world.sockets.add(SOCKETS[0]!);
    world.answering.add(SOCKETS[0]!);
    world.images = 'alpine:3\ngimpshop/general-image-worker:experimental-toolkit-v1\n';
    const detail = await engineSetup(deps());
    expect(detail.reply.sandbox).toBe('ready');
    expect(detail.socket).toBe(SOCKETS[0]);
  });

  it('image-missing: a socket answers with no worker image', async () => {
    world.executables.add(DOCKER);
    world.sockets.add(SOCKETS[2]!);
    world.answering.add(SOCKETS[2]!);
    world.images = 'alpine:3\ngimpshop/other:1\n';
    expect((await engineSetup(deps())).reply.sandbox).toBe('image-missing');
  });

  it('stopped: a colima profile or Docker.app exists but nothing answers', async () => {
    world.executables.add(DOCKER);
    world.sockets.add(SOCKETS[0]!);
    world.directories.add(nodePath.join(HOME, '.colima', 'gimpshop-image-agent'));
    expect((await engineSetup(deps())).reply.sandbox).toBe('stopped');
    world.directories = new Set(['/Applications/Docker.app']);
    expect((await engineSetup(deps())).reply.sandbox).toBe('stopped');
  });

  it('not-installed: no runtime at all', async () => {
    expect((await engineSetup(deps())).reply.sandbox).toBe('not-installed');
    expect(world.calls).toEqual([]);
  });

  it('never uses a docker found only on PATH', async () => {
    world.executables.add('/Users/dev/bin/docker');
    world.sockets.add(SOCKETS[4]!);
    world.answering.add(SOCKETS[4]!);
    expect((await engineSetup(deps())).reply.sandbox).toBe('not-installed');
    expect(world.calls).toEqual([]);
  });

  it('tries sockets in order and the first that answers wins, with a scrubbed env and 5 s cap', async () => {
    world.executables.add('/usr/local/bin/docker');
    for (const socket of SOCKETS) world.sockets.add(socket);
    world.answering.add(SOCKETS[3]!);
    world.answering.add(SOCKETS[4]!);
    const seen: Array<{ args: readonly string[]; timeoutMs: number; env: Readonly<Record<string, string>> }> = [];
    const base = deps();
    const detail = await engineSetup({ ...base, exec: async (file, args, options) => { seen.push({ args, ...options }); return base.exec(file, args, options); } });
    expect(detail.socket).toBe(SOCKETS[3]);
    const versions = seen.filter(call => call.args[2] === 'version').map(call => call.args[1]);
    expect(versions).toEqual(SOCKETS.slice(0, 4).map(socket => `unix://${socket}`));
    expect(seen.every(call => call.timeoutMs === 5000 && call.env.OPENAI_API_KEY === undefined && call.env.PATH?.startsWith('/opt/homebrew/bin:'))).toBe(true);
    expect(SOCKETS).toEqual([
      '/Users/dev/.colima/gimpshop-image-agent/docker.sock', '/Users/dev/.colima/default/docker.sock',
      '/Users/dev/.docker/run/docker.sock', '/Users/dev/.orbstack/run/docker.sock', '/var/run/docker.sock',
    ]);
  });
});

describe('planner', () => {
  it('defaults to the first signed-in CLI in the order claude, codex, agy', async () => {
    world.executables.add('/usr/local/bin/agy');
    world.executables.add(nodePath.join(HOME, '.local', 'bin', 'codex'));
    world.signedIn = new Set(['codex', 'claude']);
    let detail = await engineSetup(deps());
    expect(detail.reply.planner).toEqual({ chosen: 'codex-cli', choices: ['codex-cli', 'agy-cli'], saved: null });
    world.executables.add('/opt/homebrew/bin/claude');
    detail = await engineSetup(deps());
    expect(detail.reply.planner.chosen).toBe('claude-cli');
    expect(detail.plannerExecutable).toBe('/opt/homebrew/bin/claude');
  });

  it('never chooses a key provider by default, even with keys stored and switched on', async () => {
    world.stored.set('openai', FAKE_OPENAI);
    world.stored.set('gemini', FAKE_GEMINI);
    world.files.set(nodePath.join(userData, ENGINE_PREFERENCES_FILE), JSON.stringify({ planner: null, keyUse: { openai: true, gemini: true } }));
    const detail = await engineSetup(deps());
    expect(detail.reply.planner).toEqual({ chosen: null, choices: ['openai', 'gemini'], saved: null });
    world.executables.add('/opt/homebrew/bin/codex');
    world.signedIn.add('codex');
    expect((await engineSetup(deps())).reply.planner.chosen).toBe('codex-cli');
  });

  it('keeps the saved choice while available, and a key provider only while its switch is on', async () => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.executables.add('/opt/homebrew/bin/agy');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI);
    const d = deps();
    expect(await configureEngine(d, { planner: 'agy-cli' })).toBe('saved');
    expect((await engineSetup(d)).reply.planner.chosen).toBe('agy-cli');
    expect(await configureEngine(d, { planner: 'openai' })).toBe('unavailable-planner');
    expect(await configureEngine(d, { keyUse: { provider: 'openai', allowed: true }, planner: 'openai' })).toBe('saved');
    expect((await engineSetup(d)).reply.planner.chosen).toBe('openai');
    await configureEngine(d, { keyUse: { provider: 'openai', allowed: false } });
    expect((await engineSetup(d)).reply.planner.chosen).toBe('claude-cli');
    expect(await configureEngine(d, { planner: 'codex-cli' })).toBe('unavailable-planner');
  });

  it('replies pass the contract validator', async () => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.stored.set('gemini', FAKE_GEMINI);
    const reply = (await engineSetup(deps())).reply;
    expect(DESKTOP_CHANNELS['engine.setup'].response(reply)).toEqual(reply);
    expect(JSON.stringify(reply)).not.toContain(FAKE_GEMINI);
  });
});

describe('preferences and runtime', () => {
  it('keyUse defaults false for both providers, and only an explicit true turns one on', () => {
    expect(readPreferences(deps())).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.keyUse).toEqual({ openai: false, gemini: false });
    world.files.set(nodePath.join(userData, ENGINE_PREFERENCES_FILE), JSON.stringify({ keyUse: { openai: 'yes', gemini: 1 } }));
    expect(readPreferences(deps()).keyUse).toEqual({ openai: false, gemini: false });
    world.files.set(nodePath.join(userData, ENGINE_PREFERENCES_FILE), '{not json');
    expect(readPreferences(deps())).toEqual(DEFAULT_PREFERENCES);
  });

  it('the preferences file never holds a key', async () => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.stored.set('openai', FAKE_OPENAI);
    await configureEngine(deps(), { keyUse: { provider: 'openai', allowed: true } });
    const text = world.writes.get(nodePath.join(userData, ENGINE_PREFERENCES_FILE)) ?? '';
    expect(JSON.parse(text)).toEqual({ planner: null, keyUse: { openai: true, gemini: false } });
    expect(text).not.toContain(FAKE_OPENAI);
  });

  it('runtime is repo with a valid desktop.json, bundled with the bundle, else missing; native models read desktop.json', async () => {
    expect((await engineSetup(deps())).reply.runtime).toBe('bundled');
    expect((await engineSetup(deps())).reply.nativeModels).toBe('not-configured');
    const repo = nodePath.join(userData, 'repo');
    mkdirSync(nodePath.join(repo, 'scripts'), { recursive: true });
    writeFileSync(nodePath.join(repo, 'scripts', 'engine-launch.mjs'), '');
    const desktopJson = JSON.stringify({ engineRepo: repo, nodePath: '/opt/homebrew/bin/node', modelsPython: '/opt/venv/bin/python' });
    writeFileSync(nodePath.join(userData, 'desktop.json'), desktopJson);
    world.files.set(nodePath.join(userData, 'desktop.json'), desktopJson);
    world.files.set(nodePath.join(repo, 'scripts', 'engine-launch.mjs'), '');
    const detail = await engineSetup(deps());
    expect(detail.reply.runtime).toBe('repo');
    expect(detail.reply.nativeModels).toBe('configured');
    rmSync(nodePath.join(userData, 'desktop.json'));
    world.files = new Map();
    expect((await engineSetup(deps())).reply.runtime).toBe('missing');
  });
});

describe('bundled start', () => {
  function readySandbox(): void {
    world.executables.add(DOCKER);
    world.sockets.add(SOCKETS[0]!);
    world.answering.add(SOCKETS[0]!);
    world.images = 'gimpshop/general-image-worker:experimental-toolkit-v1\n';
  }

  it('writes exactly the listed settings and no key value', async () => {
    readySandbox();
    world.executables.add('/opt/homebrew/bin/claude');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI);
    world.stored.set('gemini', FAKE_GEMINI);
    await configureEngine(deps(), { keyUse: { provider: 'openai', allowed: true } });
    await configureEngine(deps(), { keyUse: { provider: 'gemini', allowed: true } });
    const prepared = await prepareBundledStart(deps());
    expect(prepared).not.toBeNull();
    const text = world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE)) ?? '';
    expect(JSON.parse(text)).toEqual({
      'planner-provider': 'claude-cli',
      'planner-executable': '/opt/homebrew/bin/claude',
      'planner-executable-profile': 'installed',
      sandbox: 'optional',
      'docker-socket': SOCKETS[0],
      'qualified-python-tools': 'installed',
    });
    expect(text).not.toContain(FAKE_OPENAI);
    expect(text).not.toContain(FAKE_GEMINI);
    expect(text).not.toContain('sk-');
  });

  it('leaves out the socket and python tools when the sandbox is not ready, and CLI keys for a key planner', async () => {
    world.stored.set('gemini', FAKE_GEMINI);
    await configureEngine(deps(), { keyUse: { provider: 'gemini', allowed: true }, planner: 'gemini' });
    await prepareBundledStart(deps());
    expect(JSON.parse(world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE)) ?? '')).toEqual({ 'planner-provider': 'gemini', sandbox: 'optional' });
  });

  it('the fork env carries a key only for a provider whose switch is on', async () => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI);
    world.stored.set('gemini', FAKE_GEMINI);
    // Defaults: both switches off, no key variable at all.
    expect((await prepareBundledStart(deps()))?.env).toEqual({});
    await configureEngine(deps(), { keyUse: { provider: 'openai', allowed: true } });
    const env = (await prepareBundledStart(deps()))?.env ?? {};
    expect(env).toEqual({ OPENAI_API_KEY: FAKE_OPENAI });
    expect(Object.keys(env).some(name => name.startsWith('GEMINI_') || name.startsWith('GOOGLE_'))).toBe(false);
  });

  it('chosen null: start does not fork and answers failed', async () => {
    let forks = 0;
    const fork = async (_entry: string, _args: readonly string[], _options: ForkOptionsLike): Promise<ForkedChildLike> => {
      forks += 1;
      throw new Error('never');
    };
    const setup = deps();
    const supervisor = createEngineSupervisor({
      userDataPath: userData, resourcesPath: resources, fork, prepareBundled: () => prepareBundledStart(setup),
      spawn: () => { throw new Error('no spawn'); }, isListening: async () => false, kill: () => undefined,
      startTimeOf: async () => null, onChange: () => undefined,
    });
    // The supervisor checks the bundle on disk.
    mkdirSync(nodePath.dirname(bundledEngineEntry(resources)), { recursive: true });
    writeFileSync(bundledEngineEntry(resources), '');
    const status = await supervisor.start();
    expect(status).toEqual({ state: 'failed', failure: 'no-planner' });
    expect(forks).toBe(0);
    expect(world.writes.has(nodePath.join(userData, ENGINE_SETTINGS_FILE))).toBe(false);
    expect((await engineSetup(setup)).reply.planner.chosen).toBeNull();
  });

  it('the supervisor passes the allowed key in the fork env only, never in argv', async () => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI);
    world.stored.set('gemini', FAKE_GEMINI);
    await configureEngine(deps(), { keyUse: { provider: 'openai', allowed: true } });
    const seen: Array<{ args: readonly string[]; env: Readonly<Record<string, string>> }> = [];
    const fork = async (_entry: string, args: readonly string[], options: ForkOptionsLike): Promise<ForkedChildLike> => {
      seen.push({ args, env: options.env });
      const child = Object.assign(new EventEmitter(), { pid: 4242, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
      return child as unknown as ForkedChildLike;
    };
    const setup = deps();
    mkdirSync(nodePath.dirname(bundledEngineEntry(resources)), { recursive: true });
    writeFileSync(bundledEngineEntry(resources), '');
    const supervisor = createEngineSupervisor({
      userDataPath: userData, resourcesPath: resources, fork, prepareBundled: async () => ({ env: { ...(await prepareBundledStart(setup))?.env, NODE_OPTIONS: '--require /tmp/x.js' } }),
      spawn: () => { throw new Error('no spawn'); }, isListening: async () => false, kill: () => undefined,
      startTimeOf: async () => null, onChange: () => undefined, baseEnv: { HOME, OPENAI_API_KEY: 'sk-inherited-never' },
    });
    await supervisor.start();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.env.OPENAI_API_KEY).toBe(FAKE_OPENAI);
    expect(seen[0]!.env.GEMINI_API_KEY).toBeUndefined();
    expect(seen[0]!.env.NODE_OPTIONS).toBeUndefined();
    expect(seen[0]!.args.join(' ')).not.toContain(FAKE_OPENAI);
    const log = readFileSync(nodePath.join(userData, 'logs', 'engine.log'), 'utf8');
    expect(log).not.toContain(FAKE_OPENAI);
  });
});
