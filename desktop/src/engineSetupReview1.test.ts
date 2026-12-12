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

describe('engineSetup review round 1', () => {
  it('a key switch the person turned off stays off when a planner pick was still probing', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { deps, files } = make({ isExecutable: async (path) => { await gate; return path.endsWith('/claude'); } });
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
