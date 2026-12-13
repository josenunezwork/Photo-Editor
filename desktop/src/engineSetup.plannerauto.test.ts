// The automatic planner pick needs a confirmed sign-in (u-plannerauto): an installed CLI is picked by itself only
// when its own offline status says signed in; otherwise only the person's saved choice is used. The reply carries
// `planner.saved` so the UI can tell a saved choice from an automatic one.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DESKTOP_CHANNELS, type DesktopAccountCli } from '../../src/lib/platform/host/desktopBridgeContract';
import { choosePlanner, configureEngine, ENGINE_PREFERENCES_FILE, engineSetup, prepareBundledStart, type EngineSetupDeps } from './engineSetup';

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
