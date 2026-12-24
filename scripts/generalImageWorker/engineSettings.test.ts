import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import {
  ENGINE_SETTINGS_FLAGS, INSTALLED_PYTHON_TOOLS, engineDoctor, engineDoctorPorts, engineDoctorReport, engineSettingsPath, installedPlannerProfile, installedPythonTools,
  defaultEngineImageService, mergeEngineSettings, parseEngineSettings, prepareEngineLaunch, type EngineDoctorPorts,
} from './engineSettings';
import { engineSettingsChange } from './engineSettingsSave';
import { GEMINI_IMAGE_DEFAULT_MODEL, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { geminiImageCostBound } from './imagePrices';
import { generalImageLauncherBackendConfiguration } from './launcherBackend';
import { launcherCredentialErrors } from './launcherCredentials';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_INPAINT_IMAGE_LABEL, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, parseGeneralImagePythonToolQualificationJson } from './pythonToolContext';
import { engineSettingsFor, type SetupDetail } from '../../desktop/src/engineSetup';
import { GENERAL_IMAGE_DOCKER_IMAGE } from './dockerRunner';

const readySessionClient = (credentials: Record<string, string>) => async () => ({
  SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1',
  getCachedSessionCredentials: async ({ aliases }: { profile: string; aliases: readonly string[] }) =>
    Object.fromEntries(aliases.map(alias => [alias, credentials[alias]])),
});

const settingsIn = (args: readonly string[]) => engineSettingsChange(args).set;

const ports = (overrides: Partial<EngineDoctorPorts> = {}): EngineDoctorPorts => ({
  exists: async () => true,
  command: async () => 'ok',
  environment: {},
  defaultCodexExecutable: '/opt/codex',
  loadSessionClient: async () => { throw new Error('uninjected-session-client'); },
  ...overrides,
});

describe('engine settings', () => {
  it('defaults the normal engine to a bounded image service while preserving explicit settings', () => {
    const configure = (args: string[]) => generalImageLauncherBackendConfiguration(defaultEngineImageService(args, { hasGeminiKey: true, hasOpenAIKey: true }));
    expect(configure([])).toMatchObject({ imageProviders: ['gemini', 'openai'], imageCost: 1_500_000 });
    expect(configure(['--planner-provider', 'codex-cli', '--image-provider', 'gemini'])).toMatchObject({ imageProvider: 'gemini', imageCost: 1_500_000 });
    expect(configure(['--image-providers', 'openai,gemini'])).toMatchObject({ imageProviders: ['openai', 'gemini'], imageCost: 1_500_000 });
    expect(configure(['--image-provider', 'none'])).toMatchObject({ imageCost: null });
    expect(configure(['--image-provider', 'openai', '--image-cost-micros', '250000'])).toMatchObject({ imageCost: 250_000 });
  });

  it('gives an automatic Gemini route a ceiling that admits whole-photo and reference edits on the default model', () => {
    const ceiling = (available: { hasGeminiKey: boolean; hasOpenAIKey: boolean }) => {
      const args = defaultEngineImageService([], available);
      return Number(args[args.indexOf('--image-cost-micros') + 1]);
    };
    // The service refuses a whole-photo or reference call below max(price bound, full-frame minimum): geminiImageService.ts.
    const wholePhoto = Math.max(geminiImageCostBound(GEMINI_IMAGE_DEFAULT_MODEL, '2K')!, GEMINI_IMAGE_MIN_RESERVATION_MICROS);
    expect(ceiling({ hasGeminiKey: true, hasOpenAIKey: false })).toBeGreaterThanOrEqual(wholePhoto);
    expect(ceiling({ hasGeminiKey: true, hasOpenAIKey: true })).toBeGreaterThanOrEqual(wholePhoto);
    expect(ceiling({ hasGeminiKey: false, hasOpenAIKey: true })).toBe(500_000);
  });

  const credentialCases: [Record<string, string>, string[]][] = [
    [{ gemini: 'gemini-fixture', openai: 'openai-fixture' }, ['--image-providers', 'gemini,openai', '--image-cost-micros', '1500000']],
    [{ gemini: 'gemini-fixture' }, ['--image-provider', 'gemini', '--image-cost-micros', '1500000']],
    [{ openai: 'openai-fixture' }, ['--image-provider', 'openai', '--image-cost-micros', '500000']],
    [{}, ['--image-provider', 'none']],
  ];
  it.each(credentialCases)('selects only available image providers from either selected credential source (%#)', async (available, expected) => {
    const args = ['--planner-provider', 'codex-cli'];
    const sessionArgs = [...args, '--credential-source', 'photo-editor-session'];
    const [environment, session] = await Promise.all([
      prepareEngineLaunch(args, ports({ environment: { GOOGLE_API_KEY: available.gemini, OPENAI_API_KEY: available.openai } })),
      prepareEngineLaunch(sessionArgs, ports({
        environment: { GEMINI_API_KEY: 'ignored-env-gemini', OPENAI_API_KEY: 'ignored-env-openai' },
        loadSessionClient: readySessionClient(available),
      })),
    ]);
    expect(environment.args).toEqual([...args, ...expected]);
    expect(session.args).toEqual([...sessionArgs, ...expected]);
    expect(environment.checks.find(check => check.name === 'Image service')?.ok).toBe(true);
    expect(session.checks.find(check => check.name === 'Image service')?.ok).toBe(true);
  });

  it('takes keys from the installed photo-editor session by default, not from stale environment keys', async () => {
    const args = ['--planner-provider', 'codex-cli'];
    const staleEnvironment = { GEMINI_API_KEY: 'stale-shared-gemini', OPENAI_API_KEY: 'stale-shared-openai' };
    const installed = { environment: staleEnvironment, sessionInstalled: async () => true, loadSessionClient: readySessionClient({ gemini: 'session-gemini' }) };
    const session = await prepareEngineLaunch(args, ports(installed));
    expect(session.args).toEqual([...args, '--image-provider', 'gemini', '--image-cost-micros', '1500000']);
    expect(session.checks.find(check => check.name === 'Image service')?.ok).toBe(true);
    const environment = await prepareEngineLaunch([...args, '--credential-source', 'environment'], ports(installed));
    expect(environment.args).toEqual([...args, '--credential-source', 'environment', '--image-providers', 'gemini,openai', '--image-cost-micros', '1500000']);
    const notInstalled = await prepareEngineLaunch(args, ports({ ...installed, sessionInstalled: async () => false }));
    expect(notInstalled.args).toEqual([...args, '--image-providers', 'gemini,openai', '--image-cost-micros', '1500000']);
    // An API planner whose default session cannot answer is refused; the stale environment key is never used instead.
    const refused = await engineDoctor(['--planner-provider', 'openai', '--image-provider', 'none'], ports({ ...installed, loadSessionClient: readySessionClient({}) }));
    expect(refused.find(check => check.name === 'Planner')).toMatchObject({ ok: false, detail: expect.stringContaining(launcherCredentialErrors.unavailable) });
    expect(typeof engineDoctorPorts({}, '/opt/codex').sessionInstalled).toBe('function');
  });

  it('uses the prepared service for doctor and falls back when only its credential is missing', async () => {
    const args = ['--planner-provider', 'codex-cli'];
    const configured = await prepareEngineLaunch(args, ports({ environment: { OPENAI_API_KEY: 'fixture' } }));
    expect(configured.args).toContain('500000');
    expect(configured.checks.find(check => check.name === 'Image service')).toMatchObject({ ok: true, detail: expect.stringContaining('On: openai') });
    const absent = await prepareEngineLaunch(args, ports());
    expect(generalImageLauncherBackendConfiguration(absent.args).imageCost).toBeNull();
    expect(absent.checks.find(check => check.name === 'Image service')).toMatchObject({ ok: true, detail: expect.stringContaining('Tasks use local tools') });
    expect(absent.checks.find(check => check.name === 'Planner')?.ok).toBe(true);
    const required = await prepareEngineLaunch(['--planner-provider', 'openai', '--image-provider', 'gemini'], ports());
    expect(required.checks.find(check => check.name === 'Planner')?.ok).toBe(false);
    expect(required.checks.find(check => check.name === 'Image service')?.ok).toBe(false);
  });

  it('keeps agy when the key of the service after it is missing, and says once which one was left out', async () => {
    const start = async (order: string, environment: NodeJS.ProcessEnv, more: string[] = []) => {
      const prepared = await prepareEngineLaunch(['--planner-provider', 'agy-cli', '--image-providers', order, ...more], ports({ environment, defaultAgyExecutable: '/opt/agy' }));
      return { config: generalImageLauncherBackendConfiguration(prepared.args), check: prepared.checks.find(check => check.name === 'Image service')! };
    };
    const alone = await start('agy,gemini', {}, ['--image-cost-micros', '1500000']);
    expect(alone.config).toMatchObject({ imageProvider: 'agy', imageCost: 1 });
    expect(alone.check).toMatchObject({ ok: true, detail: expect.stringContaining('On: agy') });
    expect(alone.check.detail.match(/gemini/giu)).toHaveLength(1);
    const middle = await start('agy,gemini,openai', { OPENAI_API_KEY: 'fixture' });
    expect(middle.config).toMatchObject({ imageProviders: ['agy', 'openai'], imageCost: 1_500_000 });
    expect((await start('agy,gemini', { GEMINI_API_KEY: 'fixture' })).config).toMatchObject({ imageProviders: ['agy', 'gemini'] });
  });

  it('falls back for an unavailable optional session image credential without weakening session diagnostics', async () => {
    const args = ['--planner-provider', 'codex-cli', '--credential-source', 'photo-editor-session'];
    const missing = await prepareEngineLaunch(args, ports({ loadSessionClient: readySessionClient({}) }));
    expect(generalImageLauncherBackendConfiguration(missing.args).imageCost).toBeNull();
    expect(missing.checks.find(check => check.name === 'Image service')?.detail).toContain('Tasks use local tools');
    const invalid = await prepareEngineLaunch(args, ports({ loadSessionClient: async () => ({}) }));
    expect(invalid.checks.find(check => check.name === 'Image service')).toMatchObject({ ok: false, detail: launcherCredentialErrors.protocol });
  });

  it('accepts only the worker’s own value flags and never a dash-led value', () => {
    expect(parseEngineSettings('{"planner-provider":"codex-cli","model-concurrency":2}')).toEqual({ 'planner-provider': 'codex-cli', 'model-concurrency': '2' });
    for (const text of ['[', '[]', 'null', '{"openai-api-key":"x"}', '{"port":"1"}', '{"docker-socket":""}', '{"docker-socket":"--origin"}', '{"docker-socket":true}']) {
      expect(() => parseEngineSettings(text)).toThrow();
    }
  });

  it('adds saved settings the command line did not give, and lets the command line win', () => {
    const merged = mergeEngineSettings(['--planner-provider', 'openai'], { 'planner-provider': 'codex-cli', 'docker-socket': '/run/docker.sock' });
    expect(merged).toEqual(['--planner-provider', 'openai', '--docker-socket', '/run/docker.sock']);
  });

  it('leaves CLI-only saved settings out when one run overrides the planner with an API provider', () => {
    const saved = { 'planner-provider': 'codex-cli', 'planner-executable-profile': 'installed', 'planner-executable': '/opt/codex', 'docker-socket': '/run/d.sock' } as const;
    expect(mergeEngineSettings(['--planner-provider', 'openai'], saved)).toEqual(['--planner-provider', 'openai', '--docker-socket', '/run/d.sock']);
    expect(mergeEngineSettings([], saved)).toEqual(['--docker-socket', '/run/d.sock', '--planner-provider', 'codex-cli', '--planner-executable', '/opt/codex', '--planner-executable-profile', 'installed']);
  });

  it('takes its path from the environment before the home directory', () => {
    expect(engineSettingsPath({ GIMPSHOP_ENGINE_SETTINGS: '/tmp/x.json' })).toBe('/tmp/x.json');
    expect(engineSettingsPath({})).toMatch(/\.config\/gimpshop\/engine\.json$/);
  });

  it('describes the installed planner build in the launcher’s own profile form', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'engine-profile-'));
    const file = join(folder, 'cli');
    await writeFile(file, 'abc');
    expect(await installedPlannerProfile('claude-cli', file)).toBe('3:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const codex = join(folder, 'codex-marker');
    const seen = join(folder, 'env.json');
    await writeFile(codex, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env));\nconsole.log('codex-cli 0.0.0');\n`, { mode: 0o700 });
    const profile = await installedPlannerProfile('codex-cli', codex, { PATH: process.env.PATH, HOME: folder, CODEX_HOME: join(folder, 'codex-home'), OPENAI_API_KEY: 'SENTINEL_KEY' });
    expect(profile.endsWith(':codex-cli 0.0.0')).toBe(true);
    const recorded = JSON.parse(await readFile(seen, 'utf8')) as Record<string, string | undefined>;
    expect(recorded.OPENAI_API_KEY).toBeUndefined();
    expect(recorded.CODEX_HOME).toBe(join(folder, 'codex-home'));
    expect(recorded.NO_COLOR).toBe('1');
    // An npm copy needs the `node` beside the name it was asked for by.
    expect(recorded.PATH?.split(':')[0]).toBe(await realpath(folder));
    // A tool that is replaced while it is being asked is not accepted as the build that was measured.
    await writeFile(codex, `#!${process.execPath}\nrequire('node:fs').appendFileSync(__filename, '//');\nconsole.log('codex-cli 0.0.0');\n`);
    await expect(installedPlannerProfile('codex-cli', codex, { PATH: process.env.PATH })).rejects.toThrow('changed');
  });

  it('persists planner-model and avoids leaking provider-specific executable/model overrides across providers', () => {
    expect(parseEngineSettings('{"planner-provider":"agy-cli","planner-model":"gemini-4-carbon-high"}')).toEqual({
      'planner-provider': 'agy-cli', 'planner-model': 'gemini-4-carbon-high',
    });
    const saved = {
      'planner-provider': 'codex-cli',
      'planner-executable': '/opt/codex',
      'planner-executable-profile': 'installed',
      'planner-model': 'gpt-6.2-sol',
      'docker-socket': '/run/d.sock',
    } as const;
    expect(mergeEngineSettings(['--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-high'], saved)).toEqual([
      '--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-high', '--docker-socket', '/run/d.sock', '--planner-executable-profile', 'installed',
    ]);
  });

  it('persists planner-turn-timeout-sec for CLI planners, omits it for API planners, and validates it in doctor', async () => {
    expect(parseEngineSettings('{"planner-provider":"agy-cli","planner-turn-timeout-sec":600}')).toEqual({
      'planner-provider': 'agy-cli',
      'planner-turn-timeout-sec': '600',
    });
    expect(settingsIn(['--planner-provider', 'codex-cli', '--planner-turn-timeout-sec', '600'])).toEqual({
      'planner-provider': 'codex-cli',
      'planner-turn-timeout-sec': '600',
    });
    const saved = { 'planner-provider': 'codex-cli', 'planner-turn-timeout-sec': '600' } as const;
    expect(mergeEngineSettings(['--planner-provider', 'agy-cli'], saved)).toEqual([
      '--planner-provider', 'agy-cli', '--planner-turn-timeout-sec', '600',
    ]);
    expect(mergeEngineSettings(['--planner-provider', 'openai'], saved)).toEqual([
      '--planner-provider', 'openai',
    ]);
    const valid = (await engineDoctor(['--planner-provider', 'agy-cli', '--planner-turn-timeout-sec', '600'], ports({ defaultAgyExecutable: '/opt/agy' }))).find(c => c.name === 'Planner');
    expect(valid?.ok).toBe(true);
    expect(valid?.detail).toContain('Turn timeout: 600s.');
    const tooHigh = (await engineDoctor(['--planner-provider', 'codex-cli', '--planner-turn-timeout-sec', '901'], ports())).find(c => c.name === 'Planner');
    expect(tooHigh?.ok).toBe(false);
    expect(tooHigh?.detail).toContain('--planner-turn-timeout-sec');
    const apiPlanner = (await engineDoctor(['--planner-provider', 'openai', '--planner-turn-timeout-sec', '600'], ports({ environment: { OPENAI_API_KEY: 'present' } }))).find(c => c.name === 'Planner');
    expect(apiPlanner?.ok).toBe(false);
  });

  it('persists critic-provider and critic-model settings, merges cleanly, and reports both Planner and Critic in doctor', async () => {
    expect(parseEngineSettings('{"planner-provider":"codex-cli","critic-provider":"agy-cli","critic-model":"gemini-4-carbon"}')).toEqual({
      'planner-provider': 'codex-cli',
      'critic-provider': 'agy-cli',
      'critic-model': 'gemini-4-carbon',
    });
    expect(settingsIn([
      '--planner-provider', 'codex-cli', '--critic-provider', 'agy-cli', '--critic-model', 'gemini-4-carbon',
    ])).toEqual({
      'planner-provider': 'codex-cli',
      'critic-provider': 'agy-cli',
      'critic-model': 'gemini-4-carbon',
    });
    const saved = {
      'planner-provider': 'codex-cli',
      'planner-model': 'gpt-6.2-sol',
      'critic-provider': 'agy-cli',
      'critic-model': 'gemini-4-carbon',
      'critic-executable': '/opt/agy',
      'critic-reasoning-effort': 'medium',
      'docker-socket': '/run/d.sock',
    } as const;
    // Overriding critic-provider drops stale provider-specific critic overrides.
    expect(mergeEngineSettings(['--critic-provider', 'codex-cli'], saved)).toEqual([
      '--critic-provider', 'codex-cli', '--docker-socket', '/run/d.sock', '--planner-provider', 'codex-cli', '--planner-model', 'gpt-6.2-sol',
    ]);
    // Overriding planner-provider preserves explicit saved critic-provider and its settings.
    expect(mergeEngineSettings(['--planner-provider', 'openai'], saved)).toEqual([
      '--planner-provider', 'openai', '--docker-socket', '/run/d.sock', '--critic-provider', 'agy-cli', '--critic-executable', '/opt/agy', '--critic-model', 'gemini-4-carbon', '--critic-reasoning-effort', 'medium',
    ]);

    // Doctor reports BOTH Planner and Critic lines when critic-provider differs from planner-provider.
    const checks = await engineDoctor(
      ['--planner-provider', 'codex-cli', '--planner-model', 'gpt-6.2-sol', '--critic-provider', 'agy-cli', '--critic-model', 'gemini-4-carbon'],
      ports({ defaultAgyExecutable: '/opt/agy' }),
    );
    const plannerCheck = checks.find(c => c.name === 'Planner');
    const criticCheck = checks.find(c => c.name === 'Critic');
    expect(plannerCheck?.ok).toBe(true);
    expect(plannerCheck?.detail).toContain('codex-cli at /opt/codex.');
    expect(plannerCheck?.detail).toContain('gpt-6.2-sol');
    expect(plannerCheck?.detail).toContain('routine/low');
    expect(plannerCheck?.detail).toContain('repair/low');
    expect(criticCheck?.ok).toBe(true);
    expect(criticCheck?.detail).toContain('agy-cli at /opt/agy.');
    expect(criticCheck?.detail).toContain('Model: gemini-4-carbon-low (critic/low, expert-critic/low).');

    // Doctor flags a missing critic CLI executable or invalid critic model or missing critic API key.
    const missingAgy = (await engineDoctor(
      ['--planner-provider', 'codex-cli', '--critic-provider', 'agy-cli'],
      ports({ defaultAgyExecutable: '/opt/agy', exists: async p => p !== '/opt/agy' }),
    )).find(c => c.name === 'Critic');
    expect(missingAgy?.ok).toBe(false);
    expect(missingAgy?.detail).toContain('/opt/agy');

    const missingGeminiKey = (await engineDoctor(
      ['--planner-provider', 'codex-cli', '--critic-provider', 'gemini'],
      ports(),
    )).find(c => c.name === 'Critic');
    expect(missingGeminiKey?.ok).toBe(false);
    expect(missingGeminiKey?.detail).toContain('gemini has no key');

    const badCriticProvider = (await engineDoctor(
      ['--planner-provider', 'codex-cli', '--critic-provider', 'bogus'],
      ports(),
    )).find(c => c.name === 'Critic');
    expect(badCriticProvider?.ok).toBe(false);

    // Same provider with distinct --critic-model keeps one Planner check showing all 4 routes.
    const sameSplit = await engineDoctor(
      ['--planner-provider', 'codex-cli', '--planner-model', 'gpt-6.2-sol', '--critic-model', 'gpt-6.1-sol'],
      ports(),
    );
    expect(sameSplit.find(c => c.name === 'Critic')).toBeUndefined();
    const samePlanner = sameSplit.find(c => c.name === 'Planner');
    expect(samePlanner?.ok).toBe(true);
    expect(samePlanner?.detail).toContain('routine=gpt-6.2-sol/low');
    expect(samePlanner?.detail).toContain('critic=gpt-6.1-sol/low');
  });
});

describe('engine startup check', () => {
  it('inspects the effective default sandbox image and reports it missing', async () => {
    const command = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args.includes('image')) throw new Error('absent');
      return 'ok';
    });
    const checks = await engineDoctor([], ports({ command }));
    expect(command).toHaveBeenCalledWith('docker', ['--host', 'unix:///var/run/docker.sock', 'image', 'inspect', '--format', '{{.Id}}', 'gimpshop/general-image-worker:1']);
    expect(checks.find(check => check.name === 'Sandbox image')).toMatchObject({ ok: false });
  });
  it('passes a complete CLI setup and says sign-in is checked by the first request', async () => {
    const checks = await engineDoctor(['--docker-socket', '/run/d.sock', '--docker-image', 'toolkit:1', '--planner-provider', 'codex-cli',
      '--sam31-python', '/s/python', '--sam31-checkpoint', '/s/w.pt', '--sam31-code-root', '/s/code'], ports());
    expect(checks.map(check => [check.name, check.ok])).toEqual([['Container runtime', true], ['Sandbox image', true], ['Named helpers', true], ['Object detection', true], ['Planner', true], ['Image service', true]]);
    expect(checks[4]!.detail).toContain('/opt/codex');
    expect(checks[4]!.detail).toContain('Service tier: fast (codex ultrafast).');
    expect(checks[4]!.detail).toContain('first request');
  });

  it('persists model-service-tier, defaults to fast, and reports explicit default in engine doctor', async () => {
    expect(parseEngineSettings('{"planner-provider":"codex-cli","model-service-tier":"fast"}')).toEqual({
      'planner-provider': 'codex-cli', 'model-service-tier': 'fast',
    });
    expect(settingsIn(['--planner-provider', 'codex-cli', '--model-service-tier', 'fast'])).toEqual({
      'planner-provider': 'codex-cli', 'model-service-tier': 'fast',
    });
    expect(mergeEngineSettings([], { 'planner-provider': 'codex-cli', 'model-service-tier': 'fast' })).toEqual([
      '--planner-provider', 'codex-cli', '--model-service-tier', 'fast',
    ]);
    expect(mergeEngineSettings(['--model-service-tier', 'default'], { 'model-service-tier': 'fast' })).toEqual([
      '--model-service-tier', 'default',
    ]);
    const implicitFast = (await engineDoctor(['--planner-provider', 'codex-cli'], ports())).find(c => c.name === 'Planner');
    expect(implicitFast?.ok).toBe(true);
    expect(implicitFast?.detail).toContain('Service tier: fast (codex ultrafast).');
    const explicitDefault = (await engineDoctor(['--planner-provider', 'codex-cli', '--model-service-tier', 'default'], ports())).find(c => c.name === 'Planner');
    expect(explicitDefault?.ok).toBe(true);
    expect(explicitDefault?.detail).toContain('Service tier: default.');
    const fast = (await engineDoctor(['--planner-provider', 'codex-cli', '--model-service-tier', 'fast'], ports())).find(c => c.name === 'Planner');
    expect(fast?.ok).toBe(true);
    expect(fast?.detail).toContain('Service tier: fast (codex ultrafast).');
    const invalid = (await engineDoctor(['--planner-provider', 'codex-cli', '--model-service-tier', 'turbo'], ports())).find(c => c.name === 'Planner');
    expect(invalid?.ok).toBe(false);
    expect(invalid?.detail).toContain('Invalid --model-service-tier');
    expect(invalid?.fix).toBeTruthy();
  });

  it('checks agy Gemini 4 Hydrogen low as the planner and critic when no planner is given or saved', async () => {
    const checks = await engineDoctor(['--docker-image', 'toolkit:1'], ports({ defaultAgyExecutable: '/opt/agy' }));
    const planner = checks.find(check => check.name === 'Planner');
    expect(planner).toMatchObject({ ok: true });
    expect(planner?.detail).toContain('agy-cli at /opt/agy. Model: gemini-4-hydrogen-low (routine/low, repair/low, critic/low, expert-critic/low).');
    expect(checks.some(check => check.name === 'Critic')).toBe(false);
    // With no saved planner, CLI-only saved settings now apply to the default CLI planner.
    expect(mergeEngineSettings([], { 'planner-executable-profile': 'installed' })).toEqual(['--planner-executable-profile', 'installed']);
  });

  it('names each missing piece with one thing to do about it', async () => {
    const checks = await engineDoctor(['--planner-provider', 'openai', '--sam31-python', '/s/python'], ports({ exists: async path => path === '/s/python' }));
    expect(checks.map(check => [check.name, check.ok])).toEqual([['Container runtime', false], ['Named helpers', true], ['Object detection', false], ['Planner', false], ['Image service', true]]);
    expect(checks[0]!.detail).toContain('/var/run/docker.sock');
    expect(checks[2]!.detail).toBe('Missing or not found: sam31-checkpoint, sam31-code-root.');
    for (const check of checks.filter(check => !check.ok)) expect(check.fix).toBeTruthy();
    const report = engineDoctorReport(checks);
    expect(report.match(/PROBLEM/g)).toHaveLength(3);
    expect(report.match(/Fix: /g)).toHaveLength(3);
  });

  it('treats a runtime that does not answer, a missing image and a missing CLI as problems, and no detection as a choice', async () => {
    const dead = await engineDoctor(['--docker-image', 'toolkit:1'], ports({ command: async () => { throw new Error('refused'); }, environment: { OPENAI_API_KEY: 'present' } }));
    expect(dead.map(check => [check.name, check.ok])).toEqual([['Container runtime', false], ['Named helpers', true], ['Object detection', true], ['Planner', true], ['Image service', true]]);
    const noImage = await engineDoctor(['--docker-image', 'toolkit:1', '--planner-provider', 'claude-cli'], ports({ command: async (_file, args) => { if (args.includes('image')) throw new Error('absent'); return 'ok'; } }));
    expect(noImage.map(check => [check.name, check.ok])).toEqual([['Container runtime', true], ['Sandbox image', false], ['Named helpers', true], ['Object detection', true], ['Planner', false], ['Image service', true]]);
    const session = await engineDoctor(['--planner-provider', 'gemini', '--credential-source', 'photo-editor-session'], ports({ loadSessionClient: readySessionClient({ gemini: 'AIzaSyFakeSessionPlannerKey0001' }) }));
    expect(session.find(check => check.name === 'Planner')).toMatchObject({ name: 'Planner', ok: true });
    expect(engineDoctorReport(session)).not.toContain('AIzaSyFakeSessionPlannerKey0001');

    const agy = (await engineDoctor(
      ['--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-carbon-high'],
      ports({ defaultAgyExecutable: '/opt/agy' }),
    )).find(check => check.name === 'Planner');
    expect(agy).toMatchObject({ ok: true });
    expect(agy?.detail).toContain('agy-cli at /opt/agy.');
    // Expert-critic now defaults to low effort, so every route names the same model.
    expect(agy?.detail).toContain('Model: gemini-4-carbon-low (routine/low, repair/low, critic/low, expert-critic/low).');
    expect(agy?.detail).toContain('Service tier: standard (not configurable for agy-cli).');
    expect(agy?.detail).not.toContain('Service tier: fast');

    const agyOverride = (await engineDoctor(
      ['--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-carbon-high', '--critic-reasoning-effort', 'high'],
      ports({ defaultAgyExecutable: '/opt/agy' }),
    )).find(check => check.name === 'Planner');
    expect(agyOverride).toMatchObject({ ok: true });
    expect(agyOverride?.detail).toContain('critic=gemini-4-carbon-high/high');

    const badEffort = (await engineDoctor(
      ['--planner-provider', 'codex-cli', '--routine-reasoning-effort', 'xhigh'],
      ports(),
    )).find(check => check.name === 'Planner');
    expect(badEffort).toMatchObject({ ok: false });
    expect(badEffort?.detail).toContain('--routine-reasoning-effort');

    const claudeOpus = (await engineDoctor(
      ['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-model', 'claude-opus-5-5'],
      ports(),
    )).find(check => check.name === 'Planner');
    expect(claudeOpus).toMatchObject({ ok: true });
    expect(claudeOpus?.detail).toContain('claude-opus-5-5');

    const invalidModel = (await engineDoctor(
      ['--planner-provider', 'agy-cli', '--planner-model', 'INVALID MODEL'],
      ports({ defaultAgyExecutable: '/opt/agy' }),
    )).find(check => check.name === 'Planner');
    expect(invalidModel).toMatchObject({ ok: false });
    expect(invalidModel?.fix).toBeTruthy();
  });
});

describe('image service line', () => {
  const imageService = async (args: readonly string[], overrides: Partial<EngineDoctorPorts> = {}) =>
    (await engineDoctor(args, ports(overrides))).find(check => check.name === 'Image service');
  it('says the image service is off when no per-request ceiling is set or --image-provider none overrides saved settings', async () => {
    expect(await imageService(['--planner-provider', 'codex-cli', '--image-provider', 'gemini'])).toEqual({ name: 'Image service', ok: true, detail: 'Off: tasks never send the photo to an image service.' });
    const saved = parseEngineSettings('{"image-provider":"openai","image-cost-micros":500000,"sam31-python":"/opt/sam/python"}');
    const merged = mergeEngineSettings(['--planner-provider', 'agy-cli', '--image-provider', 'none'], saved);
    expect(settingsIn(merged)).toEqual({
      'planner-provider': 'agy-cli',
      'image-provider': 'none',
      'sam31-python': '/opt/sam/python',
    });
    expect(await imageService(merged)).toEqual({ name: 'Image service', ok: true, detail: 'Off: tasks never send the photo to an image service.' });
    expect(await imageService(['--planner-provider', 'agy-cli', '--image-provider', 'none', '--image-cost-micros', '500000'])).toMatchObject({
      ok: false,
      detail: expect.stringContaining('image-cost-micros cannot be combined with image-provider none'),
    });
  });

  it('loads the provider order, honors either CLI override, and checks all configured recipients', async () => {
    const saved = parseEngineSettings('{"image-providers":"gemini,openai","image-cost-micros":1500000}');
    expect(settingsIn(mergeEngineSettings([], saved))).toEqual(saved);
    expect(settingsIn(mergeEngineSettings(['--image-provider', 'openai'], saved))).toEqual({ 'image-provider': 'openai', 'image-cost-micros': '1500000' });
    expect(settingsIn(mergeEngineSettings(['--image-providers', 'openai,gemini'], { 'image-provider': 'gemini' }))).toEqual({ 'image-providers': 'openai,gemini' });
    const args = mergeEngineSettings(['--planner-provider', 'codex-cli'], saved);
    expect(await imageService(args, { environment: { GEMINI_API_KEY: 'fixture-key' } })).toMatchObject({ ok: false, detail: expect.stringContaining('OPENAI_API_KEY') });
    expect(await imageService(args, { environment: { GEMINI_API_KEY: 'fixture-key', OPENAI_API_KEY: 'fixture-key' } })).toMatchObject({ ok: true, detail: expect.stringContaining('gemini → openai') });
  });

  it('names the provider, minimum reservation, and lower typical charge wording without inventing a price', async () => {
    const gemini = await imageService(
      ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '2000000'],
      { environment: { GEMINI_API_KEY: 'AIzaSyFakeEnvKey123456' } },
    );
    expect(gemini).toEqual({
      name: 'Image service',
      ok: true,
      detail: 'On: gemini, up to $2.00 per image request. Gemini needs $1.50 available for full-photo or reference requests. Regional edits can use a smaller allowance. Actual charges are taken from the provider’s own report. Configured, not provider-tested. A task uses it only when the person allows it and sets an image limit.',
    });
    expect(gemini?.detail).not.toMatch(/cents|\$0\./i);

    const geminiWithReceipts = await imageService(
      ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000'],
      {
        environment: { GEMINI_API_KEY: 'AIzaSyFakeEnvKey123456' },
        recordedImageChargesMicros: { gemini: [44_471, 50_403, 47_684] },
      },
    );
    expect(geminiWithReceipts).toEqual({
      name: 'Image service',
      ok: true,
      detail: 'On: gemini, up to $1.50 per image request. Gemini needs $1.50 available for full-photo or reference requests. Regional edits can use a smaller allowance. Typical recorded charge is $0.047684 from the provider’s own report. Configured, not provider-tested. A task uses it only when the person allows it and sets an image limit.',
    });

    const openai = await imageService(['--planner-provider', 'openai', '--image-cost-micros', '250000'], { environment: { OPENAI_API_KEY: 'sk-fake-openai-env-key' } });
    expect(openai?.detail).toContain('On: openai, up to $0.25 per image request.');
    expect(openai?.detail).toContain('Actual charges are typically lower than the reservation and are taken from the provider’s own report.');
    expect(await imageService(
      ['--planner-provider', 'codex-cli', '--image-provider', 'openai', '--image-cost-micros', '250000'],
      { environment: { OPENAI_API_KEY: 'sk-fake-openai-env-key' } },
    )).toMatchObject({ ok: true, detail: expect.stringContaining('On: openai, up to $0.25 per image request.') });

    expect((await imageService(
      ['--planner-provider', 'gemini', '--credential-source', 'photo-editor-session', '--image-provider', 'gemini', '--image-cost-micros', '1500000'],
      { loadSessionClient: readySessionClient({ gemini: 'AIzaSyFakeSessionKey987654' }) },
    ))?.ok).toBe(true);
  });

  it('reports missing environment keys as a problem with a fix for both Gemini and OpenAI', async () => {
    const gemini = await imageService(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '2000000']);
    expect(gemini).toMatchObject({ ok: false });
    expect(gemini?.detail).toContain('no GEMINI_API_KEY or GOOGLE_API_KEY');
    expect(gemini?.fix).toBeTruthy();

    const openai = await imageService(['--planner-provider', 'openai', '--image-provider', 'openai', '--image-cost-micros', '250000']);
    expect(openai).toMatchObject({ ok: false });
    expect(openai?.detail).toContain('no OPENAI_API_KEY');
    expect(openai?.fix).toBeTruthy();
  });

  it('runs the launcher session credential resolution and reports refusals with the launcher message and a fix', async () => {
    const args = ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--credential-source', 'photo-editor-session'];

    const legacy = await imageService(args, { loadSessionClient: async () => ({ getSessionCredentials: async () => ({ gemini: 'AIzaSyFakeLegacyKey' }) }) });
    expect(legacy).toMatchObject({ ok: false, detail: launcherCredentialErrors.protocol });
    expect(legacy?.fix).toBeTruthy();

    const cold = await imageService(args, {
      loadSessionClient: async () => ({
        SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1',
        getCachedSessionCredentials: async () => { throw new Error('cache cold for AIzaSyFakeColdSecret'); },
      }),
    });
    expect(cold).toMatchObject({ ok: false });
    expect(cold?.detail).toContain(launcherCredentialErrors.unavailable);
    expect(cold?.detail).toContain('failed check: cache-lookup');
    expect(cold?.detail).not.toContain('AIzaSyFakeColdSecret');
    expect(cold?.fix).toBeTruthy();

    const diagnostics = await imageService(args, {
      environment: { NODE_OPTIONS: '--inspect' },
      loadSessionClient: readySessionClient({ gemini: 'AIzaSyFakeDiagKey' }),
    });
    expect(diagnostics).toMatchObject({ ok: false, detail: launcherCredentialErrors.diagnostics });
    expect(diagnostics?.fix).toBeTruthy();

    const plannerSessionRefused = (await engineDoctor(
      ['--planner-provider', 'gemini', '--credential-source', 'photo-editor-session'],
      ports({ loadSessionClient: async () => ({}) }),
    )).find(check => check.name === 'Planner');
    expect(plannerSessionRefused).toMatchObject({ ok: false, detail: launcherCredentialErrors.protocol });
    expect(plannerSessionRefused?.fix).toBeTruthy();

    const invalidSource = await imageService(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--credential-source', 'shared']);
    expect(invalidSource).toMatchObject({ ok: false, detail: launcherCredentialErrors.source });
    expect(invalidSource?.fix).toBeTruthy();

    // Session refusal never falls back to an inherited environment key.
    const noFallback = await imageService(args, {
      environment: { GEMINI_API_KEY: 'AIzaSyFakeInheritedKeyNeverUsed' },
      loadSessionClient: async () => ({}),
    });
    expect(noFallback).toMatchObject({ ok: false, detail: launcherCredentialErrors.protocol });
    expect(noFallback?.detail).not.toContain('AIzaSyFakeInheritedKeyNeverUsed');

    // Invalid credential-source or diagnostics env fails even when CLI planner is used with image service off.
    const cliInvalidSource = await engineDoctor(['--planner-provider', 'codex-cli', '--credential-source', 'shared'], ports());
    expect(cliInvalidSource.some(check => !check.ok && check.detail === launcherCredentialErrors.source)).toBe(true);
  });

  it('never prints, logs, or returns a credential value in doctor output or errors', async () => {
    const fakeEnvGemini = 'AIzaSyFakeEnvSecretValue987654321';
    const fakeEnvOpenAI = 'sk-fake-env-secret-value-987654321';
    const fakeSessionGemini = 'AIzaSyFakeSessionSecretValue123456';
    const fakeThrownKey = 'sk-fake-thrown-secret-555555';
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const envChecks = await engineDoctor(
        ['--planner-provider', 'openai', '--image-provider', 'gemini', '--image-cost-micros', '1500000'],
        ports({ environment: { OPENAI_API_KEY: fakeEnvOpenAI, GEMINI_API_KEY: fakeEnvGemini } }),
      );
      const sessionChecks = await engineDoctor(
        ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--credential-source', 'photo-editor-session'],
        ports({ loadSessionClient: readySessionClient({ gemini: fakeSessionGemini }) }),
      );
      const refusedChecks = await engineDoctor(
        ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--credential-source', 'photo-editor-session'],
        ports({ loadSessionClient: async () => { throw new Error(`import failed with ${fakeThrownKey}`); } }),
      );
      const serialized = JSON.stringify([envChecks, sessionChecks, refusedChecks])
        + engineDoctorReport(envChecks)
        + engineDoctorReport(sessionChecks)
        + engineDoctorReport(refusedChecks);
      for (const secret of [fakeEnvGemini, fakeEnvOpenAI, fakeSessionGemini, fakeThrownKey]) {
        expect(serialized).not.toContain(secret);
      }
      expect(stdoutSpy).not.toHaveBeenCalled();
      expect(stderrSpy).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('names each combination the launcher refuses as a problem with a fix', async () => {
    for (const [args, detail] of [
      [['--planner-provider', 'codex-cli', '--image-cost-micros', '250000'], 'Select an image provider explicitly'],
      [['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1000'], 'not a per-request ceiling'],
      [['--image-cost-micros', '0'], 'not a per-request ceiling'],
      [['--image-cost-micros', 'lots'], 'not a per-request ceiling'],
      [['--image-cost-micros', '100000001'], 'not a per-request ceiling'],
      [['--image-provider', 'dalle', '--image-cost-micros', '250000'], 'not an image provider'],
      [['--image-best-of', '2'], 'requires the Gemini image service'],
      [['--planner-provider', 'openai', '--image-cost-micros', '250000', '--image-best-of', '2'], 'requires the Gemini image service'],
      [['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--image-best-of', '4'], 'image-best-of 4 is not valid'],
    ] as const) {
      const check = await imageService(args, { environment: { OPENAI_API_KEY: 'present', GEMINI_API_KEY: 'present' } });
      expect(check, args.join(' ')).toMatchObject({ ok: false });
      expect(check?.detail, args.join(' ')).toContain(detail);
      expect(check?.fix).toBeTruthy();
    }
  });

  it('omits a saved Gemini best-of setting when explicitly selecting OpenAI', () => {
    const saved = { 'image-provider': 'gemini', 'image-best-of': '2', 'image-cost-micros': '1500000' } as const;
    expect(mergeEngineSettings(['--image-provider', 'openai'], saved)).toEqual([
      '--image-provider', 'openai', '--image-cost-micros', '1500000',
    ]);
    expect(mergeEngineSettings([], saved)).toContain('--image-best-of');
  });

  it('persists and checks optional --image-best-of 2 for Gemini while keeping it off by default', async () => {
    expect(parseEngineSettings('{"image-best-of":2}')).toEqual({ 'image-best-of': '2' });
    expect(settingsIn(['--image-provider', 'gemini', '--image-cost-micros', '1500000', '--image-best-of', '2'])).toEqual({
      'image-provider': 'gemini', 'image-cost-micros': '1500000', 'image-best-of': '2',
    });
    const bestOf = await imageService(
      ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--image-best-of', '2'],
      { environment: { GEMINI_API_KEY: 'AIzaSyFakeEnvKey123456' } },
    );
    expect(bestOf?.ok).toBe(true);
    expect(bestOf?.detail).toContain('Best-of-2 opt-in enabled.');
  });
});

const IMAGE_ID = 'sha256:' + 'a'.repeat(64);
/** A container runtime that answers and holds the toolkit image under IMAGE_ID; every call is recorded. */
const runtime = (imageId: string | null = IMAGE_ID) => {
  const calls: (readonly string[])[] = [];
  return { calls, command: async (_file: string, args: readonly string[]) => { calls.push(args); if (args.includes('image')) { if (imageId === null) throw new Error('absent'); return imageId + '\n'; } return 'ok'; } };
};

describe('named helpers', () => {
  it('says the helpers are not configured, and that tasks then run with the planner’s own programs', async () => {
    const checks = await engineDoctor(['--docker-image', 'toolkit:1'], ports({ environment: { OPENAI_API_KEY: 'present' } }));
    expect(checks.find(check => check.name === 'Named helpers')).toEqual({ name: 'Named helpers', ok: true, detail: 'Not configured: tasks run with the planner’s own programs.' });
  });

  it('offers the helpers for the image id the runtime reports and notes host-source loading without sandbox rebuild', async () => {
    const checks = await engineDoctor(['--docker-socket', '/run/d.sock', '--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS], ports({ ...runtime(), environment: { OPENAI_API_KEY: 'present' } }));
    expect(checks.every(check => check.ok)).toBe(true);
    const detail = checks.find(check => check.name === 'Named helpers')?.detail ?? '';
    expect(detail).toContain(`Offered for toolkit:1 (${IMAGE_ID}).`);
    expect(detail).toContain('host source');
    expect(detail).toContain('no sandbox image rebuild');
  });

  it('names installed without docker-image, a missing image and an unreadable id as problems with a fix', async () => {
    for (const [args, port] of [
      [['--qualified-python-tools', INSTALLED_PYTHON_TOOLS], runtime()],
      [['--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS], runtime(null)],
      [['--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS], runtime('not-an-id')],
      [['--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS], { command: async () => { throw new Error('refused'); } }],
      [['--qualified-python-tools', '/missing/tools.json'], { ...runtime(), exists: async (path: string) => path !== '/missing/tools.json' }],
    ] as const) {
      const check = (await engineDoctor(args, ports({ ...port, environment: { OPENAI_API_KEY: 'present' } }))).find(entry => entry.name === 'Named helpers');
      expect(check).toMatchObject({ ok: false });
      expect(check?.fix).toBeTruthy();
    }
    const missing = await engineDoctor(['--qualified-python-tools', INSTALLED_PYTHON_TOOLS], ports());
    expect(missing.find(check => check.name === 'Named helpers')?.detail).toBe('installed needs docker-image.');
  });

  it('writes an owner-only qualification for the installed image and puts its path in place of installed', async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'engine-tools-'));
    const port = runtime();
    const args = ['--docker-socket', '/run/d.sock', '--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS, '--origin', 'http://127.0.0.1:5173'];
    const tools = await installedPythonTools(args, { command: port.command, temporaryDirectory });
    expect(tools).not.toBeNull();
    expect(port.calls).toEqual([['--host', 'unix:///run/d.sock', 'image', 'inspect', '--format', `{{.Id}} {{with index .Config "Labels"}}{{index . "${GENERAL_IMAGE_INPAINT_IMAGE_LABEL}"}}{{end}}`, 'toolkit:1']]);
    expect(tools!.imageId).toBe(IMAGE_ID);
    expect(tools!.path.startsWith(temporaryDirectory)).toBe(true);
    expect(tools!.args).toEqual(['--docker-socket', '/run/d.sock', '--docker-image', 'toolkit:1', '--qualified-python-tools', tools!.path, '--origin', 'http://127.0.0.1:5173']);
    expect((await stat(tools!.path)).mode & 0o777).toBe(0o600);
    expect(parseGeneralImagePythonToolQualificationJson(await readFile(tools!.path, 'utf8'))).toEqual({ imageId: IMAGE_ID, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION });
  });

  it('qualifies local inpainting only for an image with the supported label', async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'engine-tools-'));
    try {
      const args = ['--docker-image', 'toolkit:lama', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS];
      for (const label of ['lama-experimental', GENERAL_IMAGE_INPAINT_HELPER_REVISION]) {
        const { command } = runtime(`${IMAGE_ID} ${label}`);
        const tools = await installedPythonTools(args, { command, temporaryDirectory });
        const qualification = parseGeneralImagePythonToolQualificationJson(await readFile(tools!.path, 'utf8'));
        expect(qualification).toEqual({
          imageId: IMAGE_ID, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
          ...(label === GENERAL_IMAGE_INPAINT_HELPER_REVISION ? { inpaintRegion: label } : {}),
        });
      }
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('leaves a qualification path or no setting untouched, and refuses installed without an image or a usable id', async () => {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'engine-tools-'));
    const port = runtime();
    expect(await installedPythonTools(['--docker-image', 'toolkit:1', '--qualified-python-tools', '/q.json'], { command: port.command, temporaryDirectory })).toBeNull();
    expect(await installedPythonTools(['--docker-image', 'toolkit:1'], { command: port.command, temporaryDirectory })).toBeNull();
    expect(port.calls).toEqual([]);
    await expect(installedPythonTools(['--qualified-python-tools', INSTALLED_PYTHON_TOOLS], { command: port.command, temporaryDirectory })).rejects.toThrow('needs docker-image');
    await expect(installedPythonTools(['--docker-image', 'toolkit:1', '--qualified-python-tools', INSTALLED_PYTHON_TOOLS], { command: runtime('latest').command, temporaryDirectory })).rejects.toThrow('no usable image id');
    expect(await readdir(temporaryDirectory)).toEqual([]);
  });
});

describe('toolkit image at launch', () => {
  const V1 = 'gimpshop/general-image-worker:experimental-toolkit-v1';
  const LAMA = 'gimpshop/general-image-worker:experimental-toolkit-v3-lama';
  /** A runtime holding V1 (no label) and LAMA (exact label), plus a foreign image carrying the label. */
  const toolkitRuntime = () => ({
    exists: async () => true,
    command: async (_file: string, args: readonly string[]) => {
      if (args.includes('ls')) return `${V1}\n${LAMA}\n`;
      if (!args.includes('inspect')) return 'ok';
      const reference = args.at(-1);
      if (args.includes('{{.Id}}')) return reference === V1 || reference === LAMA ? `${IMAGE_ID}\n` : Promise.reject(new Error('absent'));
      const created = args.some(arg => arg.startsWith('{{.Created}}')) ? '2026-11-28T10:00:00Z ' : '';
      if (reference === V1) return `${created}${IMAGE_ID} \n`;
      if (reference === LAMA || reference === 'other/worker:lama') return `${created}${IMAGE_ID} ${GENERAL_IMAGE_INPAINT_HELPER_REVISION}\n`;
      throw new Error('absent');
    },
    environment: { OPENAI_API_KEY: 'present' },
  });
  const base = ['--image-provider', 'none', '--planner-provider', 'codex-cli'];

  it('replaces a saved image without LaMa by the installed LaMa image, qualifies its helpers, and says so in the doctor', async () => {
    const saved = [...base, '--docker-image', V1];
    const prepared = await prepareEngineLaunch(saved, ports(toolkitRuntime()), base);
    expect(prepared.args).toEqual([...base, '--docker-image', LAMA, '--qualified-python-tools', INSTALLED_PYTHON_TOOLS]);
    const sandbox = prepared.checks.find(check => check.name === 'Sandbox image');
    expect(sandbox).toMatchObject({ ok: true });
    expect(sandbox?.detail).toContain(`Using ${LAMA}`);
    expect(sandbox?.detail).toContain(V1);
    expect(prepared.checks.filter(check => !check.ok)).toEqual([]);
  });

  it('keeps an explicit command-line image and warns that it lacks LaMa', async () => {
    const cli = [...base, '--docker-image', V1];
    const prepared = await prepareEngineLaunch(cli, ports(toolkitRuntime()), cli);
    expect(prepared.args).toEqual(cli);
    const sandbox = prepared.checks.find(check => check.name === 'Sandbox image');
    expect(sandbox).toMatchObject({ ok: true });
    expect(sandbox?.detail).toContain('Warning:');
    expect(sandbox?.detail).toContain(LAMA);
  });

  it('keeps the configured image with a warning when only a foreign repository has a LaMa image', async () => {
    const runtime = toolkitRuntime();
    const foreignOnly = { ...runtime, command: async (file: string, args: readonly string[]) => args.includes('ls') ? `${V1}\nother/worker:lama\n` : runtime.command(file, args) };
    const saved = [...base, '--docker-image', V1];
    const prepared = await prepareEngineLaunch(saved, ports(foreignOnly), base);
    expect(prepared.args).toEqual(saved);
    expect(prepared.checks.find(check => check.name === 'Sandbox image')?.detail).toContain('no local LaMa inpainting');
  });

  it('prints usage and exits 0 on --help and -h without starting a server or touching credentials', async () => {
    const exec = promisify(execFile);
    const [longHelp, shortHelp] = await Promise.all([
      exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/generalImageWorker/engine.ts', '--help'], { timeout: 30_000 }),
      exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/generalImageWorker/engine.ts', '-h'], { timeout: 30_000 }),
    ]);
    for (const output of [longHelp, shortHelp]) {
      expect(output.stdout).toContain('npm run engine');
      expect(output.stdout).toContain('--save-settings');
      expect(output.stdout).toContain('--smoke');
      expect(output.stdout).toContain('npm run engine:doctor');
      for (const flag of ENGINE_SETTINGS_FLAGS) expect(output.stdout).toContain(`--${flag}`);
    }
  }, 60_000);
});

describe('engineSettings.desktopLaunch', () => {
/** The desktop app's own settings file, fed to the launcher the bundled engine runs, for each sandbox a person may have. */

const SOCKET = '/fake/docker.sock';
const V1 = 'gimpshop/general-image-worker:experimental-toolkit-v1';
const LAMA = 'gimpshop/general-image-worker:toolkit-lama';
const id = (digit: string) => 'sha256:' + digit.repeat(64);

interface FakeImage { readonly created: string; readonly id: string; readonly label?: string; readonly toolkit: boolean }
type Images = Readonly<Record<string, FakeImage>>;
const plain: FakeImage = { created: '2026-12-01T10:00:00Z', id: id('1'), toolkit: true };
const lama: FakeImage = { created: '2026-12-02T10:00:00Z', id: id('2'), label: GENERAL_IMAGE_INPAINT_HELPER_REVISION, toolkit: true };
/** An image built before the helpers' packages were added. */
const old: FakeImage = { created: '2026-10-26T10:00:00Z', id: id('3'), toolkit: false };

/** `images` null: no runtime answers. */
function fakeDocker(images: Images | null) {
  const runs = [] as string[][];
  const ports: EngineDoctorPorts = {
    exists: async path => images !== null || !path.endsWith('.sock'),
    command: async (_file, args) => {
      if (images === null) throw new Error('no runtime');
      if (args.includes('version')) return '29.0.0\n';
      if (args.includes('ls')) return Object.keys(images).map(reference => `${reference}\n`).join('');
      if (args.includes('run')) {
        runs.push([...args]);
        const image = Object.values(images).find(entry => args.includes(entry.id));
        if (!image) throw new Error('absent');
        return image.toolkit ? `${GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION}\n` : 'missing: scipy, pymatting\n';
      }
      const image = images[args.at(-1)!];
      if (!image) throw new Error('absent');
      const format = args[args.indexOf('--format') + 1]!;
      return format === '{{.Id}}' ? `${image.id}\n` : `${format.startsWith('{{.Created}}') ? `${image.created} ` : ''}${image.id} ${image.label ?? ''}\n`;
    },
    environment: {}, defaultCodexExecutable: '/opt/codex',
    loadSessionClient: async () => { throw new Error('uninjected-session-client'); },
  };
  return { ports, runs };
}

/** What the desktop app writes before a bundled start. */
function desktopSettings(sandbox: SetupDetail['reply']['sandbox']): Record<string, string> {
  const settings = engineSettingsFor({
    reply: { runtime: 'bundled', sandbox, planner: { chosen: 'claude-cli', choices: ['claude-cli'], saved: null }, keyUse: { openai: false, gemini: false }, nativeModels: 'not-configured' },
    socket: sandbox === 'ready' || sandbox === 'image-missing' ? SOCKET : null,
    plannerExecutable: '/opt/homebrew/bin/claude',
    preferences: { planner: null, keyUse: { openai: false, gemini: false } },
  }, '/Users/person/app-data');
  if (settings === null) throw new Error('no planner');
  return settings;
}

async function launch(settings: Record<string, string>, images: Images | null) {
  const docker = fakeDocker(images);
  const prepared = await prepareEngineLaunch(mergeEngineSettings([], settings), docker.ports, []);
  const value = (name: string) => { const at = prepared.args.indexOf(name); return at < 0 ? null : prepared.args[at + 1]; };
  const detail = (name: string) => prepared.checks.find(check => check.name === name)?.detail ?? '';
  return { ...prepared, runs: docker.runs, image: value('--docker-image'), tools: value('--qualified-python-tools'), detail, problems: prepared.checks.filter(check => !check.ok) };
}

describe('the desktop app’s settings start the bundled engine', () => {
  it('with no container runtime: starts without the sandbox', async () => {
    const started = await launch(desktopSettings('stopped'), null);
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null, runs: [] });
  });

  it('with a runtime and no sandbox image: starts without the sandbox and says how to build it', async () => {
    const started = await launch(desktopSettings('image-missing'), {});
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null, runs: [] });
    expect(started.detail('Sandbox image')).toContain('starts without its sandbox');
  });

  it('with the image the manual builds: starts with that image and its helpers', async () => {
    const started = await launch(desktopSettings('ready'), { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: GENERAL_IMAGE_DOCKER_IMAGE, tools: INSTALLED_PYTHON_TOOLS });
    expect(started.detail('Named helpers')).toContain(`Offered for ${GENERAL_IMAGE_DOCKER_IMAGE}`);
  });

  it('with a LaMa image, under its own tag or the default one: starts with it and needs no package check', async () => {
    for (const reference of [LAMA, GENERAL_IMAGE_DOCKER_IMAGE]) {
      const started = await launch(desktopSettings('ready'), { [reference]: lama });
      expect(started.problems).toEqual([]);
      expect(started).toMatchObject({ image: reference, tools: INSTALLED_PYTHON_TOOLS, runs: [] });
    }
  });

  it('with only another tag of our image: uses the newest of them and says so', async () => {
    const started = await launch(desktopSettings('ready'), { [V1]: plain, 'gimpshop/general-image-worker:older': { ...plain, created: '2026-11-05T10:00:00Z', id: id('4') } });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: V1, tools: INSTALLED_PYTHON_TOOLS });
    expect(started.detail('Sandbox image')).toContain(`Using ${V1}`);
  });

  it('with an image built before the helpers: starts on it without helpers and says why', async () => {
    const started = await launch(desktopSettings('ready'), { [GENERAL_IMAGE_DOCKER_IMAGE]: old });
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: GENERAL_IMAGE_DOCKER_IMAGE, tools: null });
    expect(started.detail('Named helpers')).toContain('packages they need were not found');
  });

  it('when the image went away after the app looked: still starts', async () => {
    const started = await launch(desktopSettings('ready'), {});
    expect(started.problems).toEqual([]);
    expect(started).toMatchObject({ image: null, tools: null });
  });
});

describe('plain npm run engine with nothing saved about the sandbox', () => {
  const settings = { 'planner-provider': 'codex-cli', 'docker-socket': SOCKET };

  it('offers the helpers of the default image', async () => {
    const started = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started).toMatchObject({ problems: [], image: GENERAL_IMAGE_DOCKER_IMAGE, tools: INSTALLED_PYTHON_TOOLS });
  });

  it('checks the packages in a closed container that can neither pull nor reach the network', async () => {
    const { runs } = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.slice(0, 3)).toEqual(['--host', `unix://${SOCKET}`, 'run']);
    for (const pair of [['--pull', 'never'], ['--network', 'none'], ['--cap-drop', 'ALL'], ['--user', '65534:65534']]) expect(runs[0]!.join(' ')).toContain(pair.join(' '));
    expect(runs[0]).toEqual(expect.arrayContaining(['--rm', '--read-only', plain.id]));
  });

  it('still refuses when no sandbox image is installed or its id cannot be read', async () => {
    for (const images of [{}, { [GENERAL_IMAGE_DOCKER_IMAGE]: { ...plain, id: '' } }] as Images[]) {
      const started = await launch(settings, images);
      expect(started.image).toBeNull();
      if (Object.keys(images).length === 0) expect(started.problems.map(check => check.name)).toEqual(['Sandbox image']);
    }
  });

  it('leaves a saved image without helpers exactly as saved', async () => {
    const started = await launch({ ...settings, 'docker-image': V1 }, { [V1]: plain });
    expect(started).toMatchObject({ problems: [], image: V1, tools: null, runs: [] });
  });

  it('names one command and its download size when there is no local fill', async () => {
    const started = await launch(settings, { [GENERAL_IMAGE_DOCKER_IMAGE]: plain });
    expect(started.detail('Sandbox image')).toContain('npm run engine:setup-fill');
    expect(started.detail('Sandbox image')).toContain('204 MB');
  });
});
});

describe('engineSettings.optionalSandbox', () => {
  const base = ['--planner-provider', 'codex-cli', '--image-provider', 'none'];

  function fakePorts(runtimeUp: boolean) {
    const dockerCalls = [] as string[][];
    const command = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === 'docker') {
        dockerCalls.push([...args]);
        if (!runtimeUp) throw new Error('no runtime');
        if (args.includes('--format') && args.includes('image')) return 'sha256:abc\n';
        return 'ok';
      }
      return 'ok';
    });
    const ports: EngineDoctorPorts = {
      exists: async path => runtimeUp || !path.endsWith('.sock'),
      command, environment: {}, defaultCodexExecutable: '/opt/codex',
      loadSessionClient: async () => { throw new Error('uninjected-session-client'); },
    };
    return { ports, dockerCalls };
  }

  describe('sandbox: optional', () => {
    it('required keeps a missing runtime a problem', async () => {
      const { ports } = fakePorts(false);
      const checks = await engineDoctor([...base, '--sandbox', 'required'], ports);
      expect(checks.find(check => check.name === 'Container runtime')).toMatchObject({ ok: false });
      expect(checks.every(check => check.ok)).toBe(false);
    });

    it('optional with no runtime passes every check and makes no docker call after the socket miss', async () => {
      const { ports, dockerCalls } = fakePorts(false);
      const prepared = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed', '--docker-image', 'toolkit:1'], ports);
      expect(prepared.checks.every(check => check.ok)).toBe(true);
      expect(prepared.checks.find(check => check.name === 'Container runtime')?.detail).toContain('Not running');
      expect(prepared.checks.find(check => check.name === 'Sandbox image')).toMatchObject({ ok: true });
      expect(prepared.checks.find(check => check.name === 'Named helpers')).toMatchObject({ ok: true });
      expect(dockerCalls).toHaveLength(0);
    });

    it('optional with no runtime adds no qualified-python-tools, drops an installed one, and strips sandbox', async () => {
      const { ports } = fakePorts(false);
      const plain = await prepareEngineLaunch([...base, '--sandbox', 'optional'], ports);
      expect(plain.args).not.toContain('--qualified-python-tools');
      expect(plain.args).not.toContain('--sandbox');
      const installed = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed', '--docker-image', 'toolkit:1'], ports);
      expect(installed.args).not.toContain('--qualified-python-tools');
      expect(installed.args).not.toContain('--sandbox');
      expect(installed.args).toContain('--docker-image');
      // A saved `installed` with no docker-image is not a problem while the sandbox is optional and down.
      const noImage = await prepareEngineLaunch([...base, '--sandbox', 'optional', '--qualified-python-tools', 'installed'], ports);
      expect(noImage.checks.every(check => check.ok)).toBe(true);
      expect(noImage.args).not.toContain('--qualified-python-tools');
    });

    it('with the runtime answering, optional equals required apart from the stripped flag', async () => {
      const args = [...base, '--docker-image', 'toolkit:1', '--qualified-python-tools', 'installed'];
      const required = await prepareEngineLaunch([...args, '--sandbox', 'required'], fakePorts(true).ports);
      const optional = await prepareEngineLaunch([...args, '--sandbox', 'optional'], fakePorts(true).ports);
      const absent = await prepareEngineLaunch(args, fakePorts(true).ports);
      expect(optional.checks).toEqual(required.checks);
      expect(optional.args).toEqual(required.args);
      expect(optional.args).toEqual(absent.args);
      expect(optional.args).toContain('--qualified-python-tools');
    });

    it('keeps the second outline model from the worker, and never stops a start for it', async () => {
      const plain = await prepareEngineLaunch(base, fakePorts(true).ports);
      const started = await prepareEngineLaunch(mergeEngineSettings(base, parseEngineSettings('{"outline-python":"/nowhere/python"}')), fakePorts(true).ports);
      expect(started.args).toEqual(plain.args);
      expect(started.checks.filter(check => check.name !== 'Second outline')).toEqual(plain.checks);
      expect(started.checks.find(check => check.name === 'Second outline')).toMatchObject({ ok: true, detail: expect.stringContaining('Not used') });
    });

    it('refuses an invalid sandbox value, in a settings file and on a launch', async () => {
      expect(() => parseEngineSettings('{"sandbox":"maybe"}')).toThrow(/sandbox/);
      expect(parseEngineSettings('{"sandbox":"optional"}')).toEqual({ sandbox: 'optional' });
      await expect(prepareEngineLaunch([...base, '--sandbox', 'maybe'], fakePorts(true).ports)).rejects.toThrow(/sandbox/);
      await expect(prepareEngineLaunch([...base, '--sandbox'], fakePorts(true).ports)).rejects.toThrow(/sandbox/);
    });
  });
});
