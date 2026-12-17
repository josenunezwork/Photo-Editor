import { describe, expect, it } from 'vitest';
import { configureEngine, createSandboxControl, ENGINE_PREFERENCES_FILE, prepareBundledStart, readPreferences, type EngineSetupDeps } from './engineSetup';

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
    const { deps, files } = make({ isExecutable: async path => path.endsWith('/claude') });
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
