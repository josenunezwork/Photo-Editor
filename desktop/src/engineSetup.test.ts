// engineSetup.ts over fake fs, exec and key store: sandbox states and socket order, the planner default
// (a signed-in CLI, never a key provider), key switches off by default, the settings file (exact keys, no key value), and which
// key variables reach the bundled engine's environment. No Docker, colima, CLI or real key is touched.

import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DESKTOP_CHANNELS, type DesktopAccountCli } from '../../src/lib/platform/host/desktopBridgeContract';
import {
  configureEngine,
  DEFAULT_PREFERENCES,
  dockerSockets,
  ENGINE_PREFERENCES_FILE,
  ENGINE_SETTINGS_FILE,
  engineSetup,
  nodeSetupFs,
  prepareBundledStart,
  readPreferences,
  type EngineSetupDeps,
  choosePlanner,
  createSandboxControl,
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
  /** What each installed tool answers to `--version`, and those that are launcher scripts. */
  versions: Map<string, string>;
  scripts: Set<string>;
}

let userData: string;
let resources: string;
let world: World;

function newWorld(): World {
  return { executables: new Set(), directories: new Set(), files: new Map(), sockets: new Set(), answering: new Set(), images: '', stored: new Map(), calls: [], writes: new Map(), signedIn: new Set(), versions: new Map(), scripts: new Set() };
}

function deps(): EngineSetupDeps {
  return {
    home: HOME,
    userDataPath: userData,
    resourcesPath: resources,
    exists: path => world.sockets.has(path) || world.files.has(path) || world.executables.has(path),
    isDirectory: async path => world.directories.has(path),
    isExecutable: async path => world.executables.has(path),
    canRunCli: async path => world.executables.has(path),
    isNative: async path => world.executables.has(path) && !world.scripts.has(path),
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
      if (args[0] === '--version') return world.versions.get(file) ?? '';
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

  it('uses the newest installed claude, and the first one when none answers its version', async () => {
    const homebrew = '/opt/homebrew/bin/claude';
    const own = nodePath.join(HOME, '.local', 'bin', 'claude');
    world.executables = new Set([homebrew, own]);
    world.signedIn.add('claude');
    const versions = new Map([[homebrew, '2.1.37 (Claude Code)\n'], [own, '2.1.346 (Claude Code)\n']]);
    const base = deps();
    const answering: EngineSetupDeps = { ...base, exec: async (file, args, options) => versions.get(file) ?? base.exec(file, args, options) };
    expect((await engineSetup(answering)).plannerExecutable).toBe(own);
    await prepareBundledStart(answering);
    expect(JSON.parse(world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE)) ?? '')).toMatchObject({ 'planner-executable': own });
    versions.set(homebrew, '2.2.0 (Claude Code)\n');
    expect((await engineSetup(answering)).plannerExecutable).toBe(homebrew);
    versions.clear();
    expect((await engineSetup(answering)).plannerExecutable).toBe(homebrew);
  });

  it('an AI tool in a folder others can write is no planner, though docker there is still found; the checked copy sets the search path', async () => {
    const person = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'engine-strict-')));
    try {
      const put = (relative: string) => {
        const path = nodePath.join(person, relative);
        mkdirSync(nodePath.dirname(path), { recursive: true, mode: 0o755 });
        writeFileSync(path, '#!/bin/sh\n');
        chmodSync(path, 0o755);
        return path;
      };
      const [local, global, docker] = [put('.local/bin/claude'), put('.npm-global/bin/claude'), put('brew/bin/docker')];
      const real = nodeSetupFs();
      const paths = new Map<string, string | undefined>();
      const own: EngineSetupDeps = { ...deps(), home: person, canRunCli: async path => path.startsWith(person) && real.canRunCli(path),
        exec: async (file, _args, { env }) => { paths.set(file, env.PATH); return '2.1.346\n'; } };
      expect((await engineSetup(own)).reply.planner.choices).toEqual(['claude-cli']);
      for (const file of [local, global]) expect(paths.get(file)?.split(':')[0]).toBe(nodePath.dirname(file));
      for (const file of [local, global, docker]) chmodSync(nodePath.dirname(file), 0o775);
      expect((await engineSetup(own)).reply.planner.choices).toEqual([]);
      expect(await real.isExecutable(local)).toBe(true);
      expect(await real.isExecutable(docker)).toBe(true);
    } finally { rmSync(person, { recursive: true, force: true }); }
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

describe('pictures choice', () => {
  const PREFS = () => nodePath.join(userData, ENGINE_PREFERENCES_FILE);
  const settings = () => JSON.parse(world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE)) ?? '{}') as Record<string, string>;
  const savePrefs = (value: unknown) => { world.writes.set(PREFS(), JSON.stringify(value)); };
  beforeEach(() => {
    world.executables.add('/opt/homebrew/bin/claude');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI);
    world.stored.set('gemini', FAKE_GEMINI);
  });

  it('with nothing saved, the settings file and the environment are what they were before the choice existed', async () => {
    const before = (planner: string) => `${JSON.stringify(planner === 'claude-cli'
      ? { 'planner-provider': planner, 'planner-executable': '/opt/homebrew/bin/claude', 'planner-executable-profile': 'installed', sandbox: 'optional' }
      : { 'planner-provider': planner, sandbox: 'optional' }, null, 2)}\n`;
    const cases = [
      [{ planner: null, keyUse: { openai: false, gemini: false } }, 'claude-cli', {}, null],
      [{ planner: null, keyUse: { openai: true, gemini: false } }, 'claude-cli', { OPENAI_API_KEY: FAKE_OPENAI }, 'openai'],
      [{ planner: 'claude-cli', keyUse: { openai: true, gemini: true } }, 'claude-cli', { OPENAI_API_KEY: FAKE_OPENAI, GEMINI_API_KEY: FAKE_GEMINI }, 'gemini'],
      [{ planner: 'openai', keyUse: { openai: true, gemini: true } }, 'openai', { OPENAI_API_KEY: FAKE_OPENAI, GEMINI_API_KEY: FAKE_GEMINI }, 'gemini'],
    ] as const;
    for (const [prefs, planner, env, chosen] of cases) {
      savePrefs(prefs);
      const text = world.writes.get(PREFS());
      expect((await prepareBundledStart(deps()))?.env).toEqual(env);
      expect(world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE))).toBe(before(planner));
      expect((await engineSetup(deps())).reply.pictures).toEqual({ chosen, choices: ['gemini', 'openai', 'agy', 'none'], saved: null });
      // Nothing rewrites the file until the person picks, and a planner pick alone adds no pictures choice.
      expect(world.writes.get(PREFS())).toBe(text);
    }
    savePrefs(cases[2][0]);
    await configureEngine(deps(), { planner: 'claude-cli' });
    expect(JSON.parse(world.writes.get(PREFS()) ?? '')).toEqual({ planner: 'claude-cli', keyUse: { openai: true, gemini: true } });
  });

  it('only the chosen provider’s key reaches the engine, with the matching image-provider', async () => {
    // Both switches on, as a file edited by hand or left by an older build could say.
    const on = { openai: true, gemini: true };
    const start = async (prefs: unknown) => { savePrefs(prefs); const env = (await prepareBundledStart(deps()))?.env; return { env, provider: settings()['image-provider'] }; };
    expect(await start({ planner: 'claude-cli', keyUse: on, pictures: 'gemini' })).toEqual({ env: { GEMINI_API_KEY: FAKE_GEMINI }, provider: 'gemini' });
    expect(await start({ planner: 'claude-cli', keyUse: on, pictures: 'openai' })).toEqual({ env: { OPENAI_API_KEY: FAKE_OPENAI }, provider: 'openai' });
    expect(await start({ planner: 'claude-cli', keyUse: on, pictures: 'none' })).toEqual({ env: {}, provider: 'none' });
    // A key that does the thinking still reaches it, and pictures stay off.
    expect(await start({ planner: 'openai', keyUse: on, pictures: 'none' })).toEqual({ env: { OPENAI_API_KEY: FAKE_OPENAI }, provider: 'none' });
    expect(JSON.stringify(settings())).not.toContain(FAKE_OPENAI);
  });

  it('the reply may name each provider in use once, and nothing else', async () => {
    const { reply } = await engineSetup(deps());
    const parse = DESKTOP_CHANNELS['engine.setup'].response;
    expect(parse({ ...reply, keysInUse: ['gemini'] })).toEqual({ ...reply, keysInUse: ['gemini'] });
    expect(parse(reply)).not.toHaveProperty('keysInUse');
    for (const bad of [['gemini', 'gemini'], ['other'], 'gemini', null]) expect(parse({ ...reply, keysInUse: bad }), String(bad)).toBeUndefined();
  });

  it('[R1-4] a saved choice pins the keys to this app’s own; without one nothing is written', async () => {
    savePrefs({ planner: 'claude-cli', keyUse: { openai: false, gemini: true }, pictures: 'gemini' });
    await prepareBundledStart(deps());
    expect(settings()['credential-source']).toBe('environment');
    savePrefs({ planner: 'claude-cli', keyUse: { openai: false, gemini: true } });
    await prepareBundledStart(deps());
    expect(settings()).not.toHaveProperty('credential-source');
  });

  it('[R1-1] an older setup with both keys on: a pick leaves one key reaching the engine', async () => {
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true } });
    await configureEngine(deps(), { pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } });
    expect((await prepareBundledStart(deps()))?.env).toEqual({ GEMINI_API_KEY: FAKE_GEMINI });
    expect(readPreferences(deps()).keyUse).toEqual({ openai: false, gemini: true });
  });

  it('a chosen key that is gone, switched off, unreadable or unknown means no pictures, never the other key', async () => {
    const run = async (d = deps()) => { const env = (await prepareBundledStart(d))?.env; return { env, provider: settings()['image-provider'] }; };
    const off = { env: {}, provider: 'none' };
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: false }, pictures: 'gemini' });
    expect(await run()).toEqual(off);
    expect((await engineSetup(deps())).reply.pictures).toMatchObject({ chosen: null, saved: 'gemini' });
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, pictures: 'gemini' });
    const unreadable = deps();
    expect(await run({ ...unreadable, keys: { ...unreadable.keys, get: async () => { throw new Error('locked'); } } })).toEqual(off);
    world.stored.delete('gemini');
    expect(await run()).toEqual(off);
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, pictures: 'something-newer' });
    expect(await run()).toEqual(off);
  });

  it('one save sets the choice and the switch; Off and another source turn the switch back off', async () => {
    const prefs = () => readPreferences(deps());
    expect(await configureEngine(deps(), { pictures: 'gemini' })).toBe('unavailable-pictures');
    expect(world.writes.has(PREFS())).toBe(false);
    expect(await configureEngine(deps(), { pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } })).toBe('saved');
    expect(prefs()).toEqual({ planner: null, pictures: 'gemini', keyUse: { openai: false, gemini: true } });
    expect(await configureEngine(deps(), { pictures: 'openai', keyUse: { provider: 'openai', allowed: true } })).toBe('saved');
    expect(prefs().keyUse).toEqual({ openai: true, gemini: false });
    expect(await configureEngine(deps(), { pictures: 'none' })).toBe('saved');
    expect(prefs()).toEqual({ planner: null, pictures: 'none', keyUse: { openai: false, gemini: false } });
    world.stored.delete('gemini');
    expect(await configureEngine(deps(), { pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } })).toBe('unavailable-pictures');
    expect(prefs().keyUse.gemini).toBe(false);
  });

  it('a yes for one job never pays for the other', async () => {
    // Thinking was once set to Gemini and its key switched off: choosing Gemini for pictures must not revive it.
    savePrefs({ planner: 'gemini', keyUse: { openai: false, gemini: false } });
    await configureEngine(deps(), { pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } });
    expect((await engineSetup(deps())).reply.planner.chosen).toBe('claude-cli');
    // The same the other way round.
    savePrefs({ planner: 'claude-cli', keyUse: { openai: false, gemini: false }, pictures: 'openai' });
    await configureEngine(deps(), { planner: 'openai', keyUse: { provider: 'openai', allowed: true } });
    expect((await engineSetup(deps())).reply).toMatchObject({ planner: { chosen: 'openai' }, pictures: { chosen: 'none' } });
    // Off for pictures keeps the key for thinking, and leaving it for thinking then releases it.
    await configureEngine(deps(), { pictures: 'openai' });
    await configureEngine(deps(), { pictures: 'none' });
    expect(readPreferences(deps())).toEqual({ planner: 'openai', pictures: 'none', keyUse: { openai: true, gemini: false } });
    await configureEngine(deps(), { planner: 'claude-cli' });
    expect(readPreferences(deps()).keyUse.openai).toBe(false);
  });

  it('replies and requests pass the contract, which refuses a chosen key whose switch is off', async () => {
    await configureEngine(deps(), { pictures: 'gemini', keyUse: { provider: 'gemini', allowed: true } });
    const reply = (await engineSetup(deps())).reply;
    const channel = DESKTOP_CHANNELS['engine.setup'];
    expect(channel.response(reply)).toEqual(reply);
    expect(channel.response({ ...reply, keyUse: { openai: true, gemini: false } })).toBeUndefined();
    expect(channel.response({ ...reply, pictures: { ...reply.pictures, chosen: 'something-newer' } })).toBeUndefined();
    expect(channel.response({ ...reply, pictures: { ...reply.pictures, key: 'k' } })).toBeUndefined();
    const { pictures: _pictures, ...older } = reply;
    expect(channel.response(older)).toEqual(older);
    const configure = DESKTOP_CHANNELS['engine.configure'];
    expect(configure.request({ pictures: 'none' })).toEqual({ pictures: 'none' });
    expect(configure.request({ pictures: 'agy' })).toEqual({ pictures: 'agy' });
    expect(configure.request({ pictures: 'something-newer' })).toBeUndefined();
    expect(configure.request({ pictures: null })).toBeUndefined();
  });
});

describe('pictures through the person’s own Antigravity', () => {
  const AGY = nodePath.join(HOME, '.local', 'bin', 'agy');
  const PREFS = () => nodePath.join(userData, ENGINE_PREFERENCES_FILE);
  const settings = () => JSON.parse(world.writes.get(nodePath.join(userData, ENGINE_SETTINGS_FILE)) ?? '{}') as Record<string, string>;
  const savePrefs = (value: unknown) => { world.writes.set(PREFS(), JSON.stringify(value)); };
  beforeEach(() => {
    world.executables.add('/opt/homebrew/bin/claude').add(AGY);
    world.versions.set(AGY, '1.6.4\n');
    world.signedIn.add('claude');
    world.stored.set('openai', FAKE_OPENAI).set('gemini', FAKE_GEMINI);
  });

  it('choosing it writes that service alone and switches on no key; one allowed before is switched off', async () => {
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, pictures: 'gemini' });
    expect(await configureEngine(deps(), { pictures: 'agy' })).toBe('saved');
    expect(readPreferences(deps())).toEqual({ planner: 'claude-cli', pictures: 'agy', keyUse: { openai: false, gemini: false } });
    expect(await prepareBundledStart(deps())).toEqual({ env: {}, keys: [] });
    expect(settings()).toEqual({
      'planner-provider': 'claude-cli', 'planner-executable': '/opt/homebrew/bin/claude', 'planner-executable-profile': 'installed', sandbox: 'optional',
      'image-provider': 'agy', 'credential-source': 'environment', 'agy-image-executable': AGY, 'agy-image-choice-file': PREFS(),
    });
    const { reply } = await engineSetup(deps());
    expect(reply.pictures).toMatchObject({ chosen: 'agy', saved: 'agy' });
    expect(DESKTOP_CHANNELS['engine.setup'].response(reply)).toEqual(reply);
  });

  it('is never chosen by the app: with it installed and nothing saved, nothing is chosen, written or handed over', async () => {
    world.signedIn.add('agy');
    for (const pictures of [undefined, null]) {
      savePrefs({ planner: 'agy-cli', keyUse: { openai: false, gemini: false }, ...(pictures === undefined ? {} : { pictures }) });
      const before = world.writes.get(PREFS());
      expect((await engineSetup(deps())).reply.pictures).toMatchObject({ chosen: null, saved: null });
      await prepareBundledStart(deps());
      expect(settings()).not.toHaveProperty('image-provider');
      expect(settings()).not.toHaveProperty('agy-image-executable');
      expect(world.writes.get(PREFS())).toBe(before);
    }
  });

  it('when agy is gone, pictures are off, never a paid key; it cannot be chosen until it is back', async () => {
    savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, pictures: 'agy' });
    world.executables.delete(AGY);
    expect((await engineSetup(deps())).reply.pictures).toMatchObject({ chosen: null, saved: 'agy' });
    expect((await prepareBundledStart(deps()))?.env).toEqual({});
    expect(settings()['image-provider']).toBe('none');
    expect(settings()).not.toHaveProperty('agy-image-executable');
    expect(await configureEngine(deps(), { pictures: 'agy' })).toBe('unavailable-pictures');
  });

  it('cannot be chosen when the app already knows the engine will refuse it, and what made pictures goes on doing so', async () => {
    const before = { planner: 'claude-cli', keyUse: { openai: false, gemini: true }, pictures: 'gemini' };
    const refused = async () => {
      savePrefs(before);
      expect(await configureEngine(deps(), { pictures: 'agy' })).toBe('unavailable-pictures');
      expect(readPreferences(deps())).toEqual(before);
    };
    for (const version of ['1.7.0\n', '1.5.15\n', '']) { world.versions.set(AGY, version); await refused(); }
    world.versions.set(AGY, '1.6.4\n');
    world.scripts.add(AGY);
    await refused();
    world.scripts.clear();
    expect(await configureEngine(deps(), { pictures: 'agy' })).toBe('saved');
  });

  it('the reply may name what the running engine makes pictures with, none, or that no engine runs', async () => {
    const { reply } = await engineSetup(deps());
    const parse = DESKTOP_CHANNELS['engine.setup'].response;
    const report = (uses: readonly string[], holds = uses) => ({ uses, holds });
    for (const picturesInUse of [report(['agy']), report(['gemini', 'openai']), report([], ['agy']), report([]), 'checking', 'unknown', null]) expect(parse({ ...reply, picturesInUse })).toEqual({ ...reply, picturesInUse });
    expect(parse(reply)).not.toHaveProperty('picturesInUse');
    for (const bad of ['agy', ['agy'], report(['other']), report(['none']), report(['agy', 'agy']), report(['agy'], []), { uses: [] }, { ...report([]), key: 'x' }, true]) expect(parse({ ...reply, picturesInUse: bad }), String(bad)).toBeUndefined();
  });

  it('a start says nothing about pictures and asks agy nothing: only the engine knows what it will use', async () => {
    const asked = vi.fn(deps().exec);
    for (const pictures of ['agy', 'gemini', 'none', undefined]) {
      savePrefs({ planner: 'claude-cli', keyUse: { openai: true, gemini: true }, ...(pictures === undefined ? {} : { pictures }) });
      expect(Object.keys((await prepareBundledStart({ ...deps(), exec: asked }))!).sort()).toEqual(['env', 'keys']);
    }
    expect(asked.mock.calls.filter(([file]) => file === AGY)).toEqual([]);
  });

  it('waits as long for agy to say its version as the engine does, and refuses one that does not', async () => {
    savePrefs({ planner: 'claude-cli', keyUse: { openai: false, gemini: false } });
    const waits: number[] = [];
    const slow = (seconds: number): EngineSetupDeps => ({ ...deps(), exec: async (file, args, options) => {
      if (file !== AGY) return deps().exec(file, args, options);
      waits.push(options.timeoutMs);
      if (seconds * 1000 > options.timeoutMs) throw new Error('timeout');
      return '1.6.4\n';
    } });
    expect(await configureEngine(slow(16), { pictures: 'agy' })).toBe('unavailable-pictures');
    expect(await configureEngine(slow(6), { pictures: 'agy' })).toBe('saved');
    expect(waits).toEqual([15_000, 15_000]);
  });

  it('names no second program when agy also does the thinking', async () => {
    savePrefs({ planner: 'agy-cli', keyUse: { openai: false, gemini: false }, pictures: 'agy' });
    await prepareBundledStart(deps());
    expect(settings()).toMatchObject({ 'planner-executable': AGY, 'image-provider': 'agy', 'agy-image-choice-file': PREFS() });
    expect(settings()).not.toHaveProperty('agy-image-executable');
  });
});

describe('engineSetup.plannerauto', () => {
  // The automatic planner pick needs a confirmed sign-in (u-plannerauto): an installed CLI is picked by itself only
  // when its own offline status says signed in; otherwise only the person's saved choice is used. The reply carries
  // `planner.saved` so the UI can tell a saved choice from an automatic one.




  const HOME = '/Users/dev';
  const OFF = { openai: false, gemini: false } as const;
  const CLAUDE = '/opt/homebrew/bin/claude';
  const CODEX = '/opt/homebrew/bin/codex';
  const AGY = '/opt/homebrew/bin/agy';

  let userData: string;
  let executables: Set<string>;
  let files: Map<string, string>;
  let signedIn: Partial<Record<DesktopAccountCli['id'], DesktopAccountCli['signedIn']>>;
  let readerCalls: number;

  function deps(overrides: Partial<EngineSetupDeps> = {}): EngineSetupDeps {
    return {
      home: HOME,
      userDataPath: userData,
      exists: path => files.has(path),
      isDirectory: async () => false,
      isExecutable: async path => executables.has(path),
      canRunCli: async path => executables.has(path),
      readText: path => files.get(path) ?? null,
      writeAtomic: async (path, text) => { files.set(path, text); },
      exec: async () => { throw new Error('no tools'); },
      keys: { list: async () => [], get: async () => null },
      cliSignIns: async () => {
        readerCalls += 1;
        return { clis: (['claude', 'codex', 'gemini', 'agy'] as const).map(id => ({ id, installed: true, signedIn: signedIn[id] ?? 'unknown' })) };
      },
      baseEnv: { HOME },
      ...overrides,
    };
  }

  beforeEach(() => {
    userData = mkdtempSync(nodePath.join(tmpdir(), 'engine-plannerauto-'));
    executables = new Set();
    files = new Map();
    signedIn = {};
    readerCalls = 0;
  });

  afterEach(() => { rmSync(userData, { recursive: true, force: true }); });

  describe('choosePlanner', () => {
    const all = ['claude-cli', 'codex-cli', 'agy-cli', 'openai'] as const;
    it('picks by itself only a CLI whose sign-in is confirmed, in the order claude, codex, agy', () => {
      expect(choosePlanner(null, all, OFF, new Set())).toBeNull();
      expect(choosePlanner(null, all, OFF, new Set(['codex-cli']))).toBe('codex-cli');
      expect(choosePlanner(null, all, OFF, new Set(['codex-cli', 'claude-cli']))).toBe('claude-cli');
      expect(choosePlanner(null, ['codex-cli'], OFF, new Set(['claude-cli']))).toBeNull();
    });

    it('keeps the saved choice whatever its sign-in, and never picks a key provider by itself', () => {
      expect(choosePlanner('agy-cli', all, OFF, new Set())).toBe('agy-cli');
      expect(choosePlanner('openai', all, { openai: true, gemini: false }, new Set())).toBe('openai');
      expect(choosePlanner('openai', all, OFF, new Set(['codex-cli']))).toBe('codex-cli');
      expect(choosePlanner(null, all, { openai: true, gemini: true }, new Set(['openai' as never]))).toBeNull();
    });
  });

  describe('engineSetup automatic pick', () => {
    it('installed claude with an unconfirmed sign-in is not chosen', async () => {
      executables.add(CLAUDE);
      for (const state of ['no', 'unknown'] as const) {
        signedIn = { claude: state };
        const reply = (await engineSetup(deps())).reply;
        expect(reply.planner).toEqual({ chosen: null, choices: ['claude-cli'], saved: null });
      }
    });

    it('a confirmed sign-in is chosen, skipping an earlier unconfirmed one', async () => {
      executables.add(CLAUDE);
      executables.add(CODEX);
      signedIn = { claude: 'no', codex: 'yes' };
      const detail = await engineSetup(deps());
      expect(detail.reply.planner).toEqual({ chosen: 'codex-cli', choices: ['claude-cli', 'codex-cli'], saved: null });
      expect(detail.plannerExecutable).toBe(CODEX);
    });

    it('agy has no offline status, so it is never picked by itself; saved, it is used', async () => {
      executables.add(AGY);
      expect((await engineSetup(deps())).reply.planner.chosen).toBeNull();
      expect(await configureEngine(deps(), { planner: 'agy-cli' })).toBe('saved');
      expect((await engineSetup(deps())).reply.planner).toEqual({ chosen: 'agy-cli', choices: ['agy-cli'], saved: 'agy-cli' });
    });

    it('a saved choice is kept while its sign-in is no, and the sign-in reader is not asked', async () => {
      executables.add(CLAUDE);
      executables.add(CODEX);
      signedIn = { claude: 'no', codex: 'yes' };
      files.set(nodePath.join(userData, ENGINE_PREFERENCES_FILE), JSON.stringify({ planner: 'claude-cli', keyUse: OFF }));
      const reply = (await engineSetup(deps())).reply;
      expect(reply.planner).toEqual({ chosen: 'claude-cli', choices: ['claude-cli', 'codex-cli'], saved: 'claude-cli' });
      expect(readerCalls).toBe(0);
    });

    it('a saved choice no longer installed is reported as saved; chosen falls back to a confirmed one', async () => {
      executables.add(CLAUDE);
      signedIn = { claude: 'yes' };
      files.set(nodePath.join(userData, ENGINE_PREFERENCES_FILE), JSON.stringify({ planner: 'agy-cli', keyUse: OFF }));
      const reply = (await engineSetup(deps())).reply;
      expect(reply.planner).toEqual({ chosen: 'claude-cli', choices: ['claude-cli'], saved: 'agy-cli' });
      expect(DESKTOP_CHANNELS['engine.setup'].response(reply)).toEqual(reply);
    });

    it('no reader, or a reader that fails: nothing is picked by itself and setup still answers', async () => {
      executables.add(CLAUDE);
      signedIn = { claude: 'yes' };
      expect((await engineSetup(deps({ cliSignIns: undefined }))).reply.planner.chosen).toBeNull();
      const failing = deps({ cliSignIns: async () => { throw new Error('sandbox-exec missing'); } });
      expect((await engineSetup(failing)).reply.planner.chosen).toBeNull();
      expect(await prepareBundledStart(failing)).toBeNull();
    });
  });
});

describe('engineSetupReview1', () => {
const HOME = '/Users/dev';
const UD = '/Users/dev/ud';
function make(over: Partial<EngineSetupDeps> = {}) {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const deps: EngineSetupDeps = {
    home: HOME, userDataPath: UD, resourcesPath: '/res',
    exists: () => false,
    isDirectory: async () => false,
    isExecutable: async () => false,
    canRunCli: async () => false,
    readText: path => files.get(path) ?? null,
    writeAtomic: async (path, text) => { files.set(path, text); },
    exec: async (file, args) => { calls.push([file, ...args].join(' ')); return ''; },
    keys: { list: async () => ['openai'], get: async () => 'sk-fake-0123456789' },
    baseEnv: { HOME },
    ...over,
  };
  return { deps, files, calls };
}

describe('engineSetup review round 1', () => {
  it('a key switch the person turned off stays off when a planner pick was still probing', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { deps, files } = make({ canRunCli: async (path) => { await gate; return path.endsWith('/claude'); } });
    files.set(`${UD}/${ENGINE_PREFERENCES_FILE}`, JSON.stringify({ planner: null, keyUse: { openai: true, gemini: false } }));
    const pick = configureEngine(deps, { planner: 'claude-cli' }); // slow: probes first
    const off = await configureEngine(deps, { keyUse: { provider: 'openai', allowed: false } });
    expect(off).toBe('saved');
    expect(readPreferences(deps).keyUse.openai).toBe(false);
    release();
    expect(await pick).toBe('saved');
    expect(readPreferences(deps).keyUse.openai).toBe(false);
    const prepared = await prepareBundledStart(deps);
    expect(prepared?.env.OPENAI_API_KEY).toBeUndefined();
  });

  it('does not stop at quit a colima that was already running (docker CLI not in the fixed folders)', async () => {
    // The person's colima profile is up; its socket exists; docker lives elsewhere (e.g. ~/.docker/bin), so no probe runs.
    const { deps, calls } = make({
      exists: path => path === `${HOME}/.colima/default/docker.sock`,
      isDirectory: async path => path === `${HOME}/.colima/default`,
      isExecutable: async path => path === '/opt/homebrew/bin/colima',
    });
    const control = createSandboxControl(deps);
    await control.start(); // `colima start` on a running profile exits 0
    await control.stopIfStarted();
    expect(calls.filter(call => call.includes(' stop'))).toEqual([]);
  });

  it('does not stop at quit a colima that was running when the 5 s probe did not answer', async () => {
    const sock = `${HOME}/.colima/default/docker.sock`;
    const { deps, calls } = make({
      exists: path => path === sock,
      isDirectory: async path => path === `${HOME}/.colima/default`,
      isExecutable: async path => path === '/opt/homebrew/bin/colima' || path === '/opt/homebrew/bin/docker',
    });
    const exec: EngineSetupDeps['exec'] = async (file, args) => { calls.push([file, ...args].join(' ')); if (file.endsWith('/docker')) throw new Error('timeout'); return ''; };
    const control = createSandboxControl({ ...deps, exec });
    await control.start();
    await control.stopIfStarted();
    expect(calls.filter(call => call.includes('colima stop'))).toEqual([]);
  });
});
});

describe('engineSetupReview2', () => {
const HOME = '/Users/dev';
const UD = '/Users/dev/ud';
const PREFS = `${UD}/${ENGINE_PREFERENCES_FILE}`;
function make(over: Partial<EngineSetupDeps> = {}) {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const deps: EngineSetupDeps = {
    home: HOME, userDataPath: UD, resourcesPath: '/res',
    exists: () => false,
    isDirectory: async () => false,
    isExecutable: async () => false,
    canRunCli: async () => false,
    readText: path => files.get(path) ?? null,
    writeAtomic: async (path, text) => { await new Promise(r => setTimeout(r, 3)); files.set(path, text); },
    exec: async (file, args) => { calls.push([file, ...args].join(' ')); return ''; },
    keys: { list: async () => ['openai', 'gemini'], get: async () => 'sk-fake-0123456789' },
    baseEnv: { HOME, OPENAI_API_KEY: 'sk-env-leak' },
    ...over,
  };
  return { deps, files, calls };
}

describe('review 2', () => {
  it('many interleaved configures: every switch and the pick survive', async () => {
    const { deps, files } = make({ canRunCli: async path => path.endsWith('/claude') });
    files.set(PREFS, JSON.stringify({ planner: null, keyUse: { openai: true, gemini: false } }));
    const results = await Promise.all([
      configureEngine(deps, { planner: 'claude-cli' }),
      configureEngine(deps, { keyUse: { provider: 'openai', allowed: false } }),
      configureEngine(deps, { planner: 'claude-cli', keyUse: { provider: 'gemini', allowed: true } }),
      configureEngine(deps, { keyUse: { provider: 'gemini', allowed: false } }),
      configureEngine(deps, { planner: 'claude-cli' }),
    ]);
    expect(results).toEqual(['saved', 'saved', 'saved', 'saved', 'saved']);
    const prefs = readPreferences(deps);
    expect(prefs.keyUse.openai).toBe(false);
    expect(prefs.planner).toBe('claude-cli');
    const prepared = await prepareBundledStart(deps);
    expect(prepared?.env.OPENAI_API_KEY).toBeUndefined();
  });

  it('does not stop at quit a running colima profile that has no docker.sock (containerd runtime)', async () => {
    // Profile dir exists, no docker.sock; `colima status` exits 0 = the person's colima is running.
    const { deps, calls } = make({
      isDirectory: async path => path === `${HOME}/.colima/default`,
      isExecutable: async path => path === '/opt/homebrew/bin/colima',
    });
    const control = createSandboxControl(deps);
    await control.start(); // `colima start` on a running profile exits 0
    await control.stopIfStarted();
    expect(calls.filter(call => call.includes(' stop'))).toEqual([]); // RED
  });

  it('containerd-runtime colima already up (containerd.sock only) is not stopped at quit', async () => {
    const { deps, calls } = make({
      exists: path => path === `${HOME}/.colima/default/containerd.sock`,
      isDirectory: async path => path === `${HOME}/.colima/default`,
      isExecutable: async path => path === '/opt/homebrew/bin/colima',
    });
    const control = createSandboxControl(deps);
    await control.start();
    await control.stopIfStarted();
    expect(calls.filter(call => call.includes(' stop'))).toEqual([]);
  });
});
});
