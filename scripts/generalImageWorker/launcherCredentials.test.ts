import { describe, expect, it, vi } from 'vitest';
import { generalImageLauncherCredentials, generalImageLauncherCredentialSource, launcherCredentialErrors } from './launcherCredentials';
import type { GeneralImageLauncherBackendConfiguration } from './launcherBackend';

const inspectPath = vi.hoisted(() => vi.fn());
vi.mock('node:fs/promises', () => ({ lstat: inspectPath }));

const configuration = (plannerProvider: GeneralImageLauncherBackendConfiguration['plannerProvider'], imageProvider: 'openai' | 'gemini', imageCost: number | null): GeneralImageLauncherBackendConfiguration => ({ plannerProvider, imageProvider, imageCost, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4 });

describe('General Image launcher credential source', () => {
  it('asks the session cache for nothing when a CLI planner runs without an image service', async () => {
    const load = vi.fn(async () => { throw new Error('Must not load.'); });
    expect(await generalImageLauncherCredentials('photo-editor-session', configuration('codex-cli', 'openai', null), {}, load)).toEqual({});
    expect(await generalImageLauncherCredentials('photo-editor-session', { ...configuration('codex-cli', 'openai', null), criticProvider: 'agy-cli' }, {}, load)).toEqual({});
    expect(load).not.toHaveBeenCalled();
  });

  it('requests session credentials for an API critic provider alongside a CLI or different API planner', async () => {
    const getCachedSessionCredentials = vi.fn(async ({ aliases }: { profile: string; aliases: readonly string[] }) =>
      Object.fromEntries(aliases.map(alias => [alias, 'fixture-' + alias])));
    const environment = {
      get OPENAI_API_KEY(): never { throw new Error('Inherited key accessed.'); },
      get GEMINI_API_KEY(): never { throw new Error('Inherited key accessed.'); },
      get GOOGLE_API_KEY(): never { throw new Error('Inherited key accessed.'); },
    };
    const load = async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials });
    const cliPlusGemini = await generalImageLauncherCredentials(
      'photo-editor-session',
      { ...configuration('codex-cli', 'openai', null), criticProvider: 'gemini' },
      environment,
      load,
    );
    expect(getCachedSessionCredentials).toHaveBeenCalledWith({ profile: 'photo-editor', aliases: ['gemini'] });
    expect(cliPlusGemini).toEqual({ GEMINI_API_KEY: 'fixture-gemini' });

    const openaiPlusGemini = await generalImageLauncherCredentials(
      'photo-editor-session',
      { ...configuration('openai', 'openai', null), criticProvider: 'gemini' },
      environment,
      load,
    );
    expect(getCachedSessionCredentials).toHaveBeenLastCalledWith({ profile: 'photo-editor', aliases: ['openai', 'gemini'] });
    expect(openaiPlusGemini).toEqual({ OPENAI_API_KEY: 'fixture-openai', GEMINI_API_KEY: 'fixture-gemini' });
  });

  it('preserves default environment selection and requires an explicit closed session flag', () => {
    expect(generalImageLauncherCredentialSource([])).toBe('environment');
    expect(generalImageLauncherCredentialSource(['--credential-source', 'environment'])).toBe('environment');
    expect(generalImageLauncherCredentialSource(['--credential-source', 'photo-editor-session'])).toBe('photo-editor-session');
    for (const args of [['--credential-source'], ['--credential-source', 'shared'], ['--credential-source', '/tmp/client.mjs'], ['--credential-source', 'environment', '--credential-source', 'photo-editor-session']]) {
      expect(() => generalImageLauncherCredentialSource(args)).toThrow(launcherCredentialErrors.source);
    }
  });

  it('does not load the cache or copy unrelated environment data in default mode', async () => {
    const environment = { OPENAI_API_KEY: 'fixture-environment', NODE_OPTIONS: '--fixture', OTHER_SETTING: 'retained' };
    const load = vi.fn(async () => { throw new Error('Must not load.'); });
    expect(await generalImageLauncherCredentials('environment', configuration('openai', 'openai', null), environment, load)).toBe(environment);
    expect(load).not.toHaveBeenCalled();
    expect(environment.OTHER_SETTING).toBe('retained');
  });

  it.each([
    ['openai', 'openai', null, ['openai']],
    ['openai', 'gemini', null, ['openai']],
    ['gemini', 'openai', null, ['gemini']],
    ['gemini', 'gemini', 1500000, ['gemini']],
    ['openai', 'gemini', 1500000, ['openai', 'gemini']],
    ['codex-cli', 'gemini', 1500000, ['gemini']],
    ['claude-cli', 'gemini', 1500000, ['gemini']],
  ] as const)('requests only active recipients for %s/%s/%s', async (planner, image, cost, aliases) => {
    const getCachedSessionCredentials = vi.fn(async () => Object.fromEntries(aliases.map(alias => [alias, 'fixture-' + alias])));
    const environment = { get OPENAI_API_KEY(): never { throw new Error('Inherited key accessed.'); }, get GEMINI_API_KEY(): never { throw new Error('Inherited key accessed.'); }, get GOOGLE_API_KEY(): never { throw new Error('Inherited key accessed.'); } };
    const result = await generalImageLauncherCredentials('photo-editor-session', configuration(planner, image, cost), environment, async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials }));
    expect(getCachedSessionCredentials).toHaveBeenCalledExactlyOnceWith({ profile: 'photo-editor', aliases });
    expect(result).toEqual(Object.fromEntries(aliases.map(alias => [alias === 'openai' ? 'OPENAI_API_KEY' : 'GEMINI_API_KEY', 'fixture-' + alias])));
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each(['NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_OPTIONS'])('refuses diagnostics before loading for %s', async name => {
    const load = vi.fn(async () => ({}));
    await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), { [name]: '' }, load)).rejects.toThrow(launcherCredentialErrors.diagnostics);
    expect(load).not.toHaveBeenCalled();
  });

  it('sanitizes cache and module failures without environment fallback', async () => {
    const inherited = { OPENAI_API_KEY: 'fixture-inherited' };
    for (const load of [async () => { throw new Error('fixture-private-detail'); }, async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: async () => { throw new Error('fixture-private-detail'); } })]) {
      await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), inherited, load)).rejects.toThrow(launcherCredentialErrors.unavailable);
    }
    expect(inherited).toEqual({ OPENAI_API_KEY: 'fixture-inherited' });
  });

  it('names the check that refused, never what it read', async () => {
    const cases = [
      [async () => { throw new Error('fixture-private-detail'); }, 'client-import'],
      [async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: async () => { throw new Error('fixture-private-detail'); } }), 'cache-lookup'],
      [async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: async () => ({ openai: 'fixture private-detail' }) }), 'response-shape'],
    ] as const;
    for (const [load, check] of cases) {
      const error = await generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {}, load).then(() => null, (caught: unknown) => caught as Error);
      expect(error?.message).toBe(`${launcherCredentialErrors.unavailable} (failed check: ${check})`);
    }
  });

  it.each([null, {}, { openai: '' }, { openai: ' padded ' }, { openai: 'line\nbreak' }, { openai: 'x'.repeat(16385) }, { openai: 'fixture', gemini: 'unexpected' }])('refuses malformed responses %j', async response => {
    await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {}, async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: async () => response }))).rejects.toThrow(launcherCredentialErrors.unavailable);
  });

  it('refuses a legacy or mismatched client without invoking either credential method', async () => {
    const lookup = vi.fn(async () => ({ openai: 'fixture' }));
    for (const client of [{ getSessionCredentials: lookup }, { SESSION_CACHE_ONLY_PROTOCOL: 'other', getCachedSessionCredentials: lookup }, {}]) {
      await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {}, async () => client)).rejects.toThrow(launcherCredentialErrors.protocol);
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not invoke credential response accessors', async () => {
    const read = vi.fn(() => 'fixture');
    const response = Object.defineProperty({}, 'openai', { enumerable: true, get: read });
    await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {}, async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: async () => response }))).rejects.toThrow(launcherCredentialErrors.unavailable);
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses missing installation metadata before importing the installed client', async () => {
    inspectPath.mockReset().mockRejectedValue(new Error('fixture-private-path'));
    await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {})).rejects.toThrow(launcherCredentialErrors.unavailable);
    expect(inspectPath).toHaveBeenCalledTimes(1);
  });

  it.each(['symlink', 'owner', 'writable', 'type'])('refuses unsafe helper dependency metadata: %s', async reason => {
    const uid = process.getuid?.();
    const directory = { uid, mode: 0o700, isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
    const file = { uid, mode: 0o600, isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
    const unsafe = { ...file, ...(reason === 'symlink' ? { isSymbolicLink: () => true } : reason === 'owner' ? { uid: (uid ?? 0) + 1 } : reason === 'writable' ? { mode: 0o620 } : { isFile: () => false }) };
    inspectPath.mockReset();
    for (let index = 0; index < 4; index++) inspectPath.mockResolvedValueOnce(directory);
    inspectPath.mockResolvedValueOnce(file).mockResolvedValueOnce(unsafe);
    await expect(generalImageLauncherCredentials('photo-editor-session', configuration('openai', 'openai', null), {})).rejects.toThrow(launcherCredentialErrors.unavailable);
    expect(inspectPath).toHaveBeenCalledTimes(6);
    expect(inspectPath.mock.calls[4][0]).toMatch(/\/session\/client\.mjs$/);
    expect(inspectPath.mock.calls[5][0]).toMatch(/\/session\/server\.mjs$/);
  });

});
