import { describe, expect, it } from 'vitest';
import { configureEngine, createSandboxControl, ENGINE_PREFERENCES_FILE, prepareBundledStart, readPreferences, type EngineSetupDeps } from './engineSetup';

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
    readText: path => files.get(path) ?? null,
    writeAtomic: async (path, text) => { files.set(path, text); },
    exec: async (file, args) => { calls.push([file, ...args].join(' ')); return ''; },
    keys: { list: async () => ['openai'], get: async () => 'sk-fake-0123456789' },
    baseEnv: { HOME },
    ...over,
  };
  return { deps, files, calls };
}

describe('review 2', () => {
  it('a key switch turned off stays off when a planner pick finishes probing while the switch write is still on disk I/O', async () => {
    // writeAtomic is temp file + rename: it takes time, and writes land in the order they were started.
    const files = new Map<string, string>();
    const pending: Array<() => void> = [];
    const { deps } = make({
      readText: path => files.get(path) ?? null,
      isExecutable: async path => path.endsWith('/claude'),
      writeAtomic: (path, text) => new Promise<void>((resolve) => { pending.push(() => { files.set(path, text); resolve(); }); }),
    });
    files.set(`${UD}/${ENGINE_PREFERENCES_FILE}`, JSON.stringify({ planner: null, keyUse: { openai: true, gemini: false } }));
    const off = configureEngine(deps, { keyUse: { provider: 'openai', allowed: false } }); // read: on; write started, not landed
    const pick = configureEngine(deps, { planner: 'claude-cli' }); // probes end, re-reads: still on
    const landNext = async (n: number): Promise<void> => {
      for (let i = 0; i < 50 && pending.length < n; i += 1) await new Promise(resolve => setTimeout(resolve, 1));
      pending[n - 1]?.();
    };
    await landNext(1); // the switch-off lands (serialised: the pick's write only starts after it)
    await landNext(2); // then the pick's copy lands
    expect(await off).toBe('saved');
    expect(await pick).toBe('saved');
    expect(readPreferences(deps).keyUse.openai).toBe(false); // RED: on again
    const prepared = await prepareBundledStart({ ...deps, writeAtomic: async () => undefined });
    expect(prepared?.env.OPENAI_API_KEY).toBeUndefined(); // RED: key in the fork env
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
