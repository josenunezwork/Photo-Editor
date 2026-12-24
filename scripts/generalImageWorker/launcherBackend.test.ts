import { createHash } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { defaultEngineImageService } from './engineSettings';
import { generalImageLauncherCredentials } from './launcherCredentials';
import { createGeneralImageLauncherBackend, FOLLOWS_INSTALL_PREFIX, generalImageLauncherBackendConfiguration } from './launcherBackend';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

// The stand-ins for agy are scripts, which its image service refuses (agyImageService.test.ts tests that).
vi.mock('./nativeProgram', () => ({ isNativeProgram: async () => true }));

describe('General Image launcher recipient configuration', () => {
  it('keeps OpenAI selectable without enabling an image service', () => {
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai'])).toEqual({ plannerProvider: 'openai', imageProvider: 'openai', imageCost: null, model: undefined, maxRepairCallsPerTask: 24, maxConcurrentModelCalls: 4 });
  });

  it('defaults the planner and critic to agy Gemini 4 Hydrogen at low effort on every route', async () => {
    const config = generalImageLauncherBackendConfiguration([]);
    expect(config).toEqual({ plannerProvider: 'agy-cli', imageProvider: 'openai', imageCost: null, model: undefined, maxRepairCallsPerTask: 24, maxConcurrentModelCalls: 4 });
    const environment = { get OPENAI_API_KEY(): never { throw new Error('A CLI planner reads no key.'); } };
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('A CLI planner must not fetch.'); });
    const status = await createGeneralImageLauncherBackend({ ...config, plannerExecutable: '/nonexistent/agy' }, environment, 'worker-1', fetcher)
      .status(new AbortController().signal);
    const hydrogen = { model: 'gemini-4-hydrogen-low' };
    expect(status).toMatchObject({ provider: 'agy-cli' });
    expect(status.modelRouting).toMatchObject({ plannerProvider: 'agy-cli', routine: hydrogen, repair: hydrogen, critic: hydrogen, 'expert-critic': hydrogen });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not dispatch an image edit with default settings even when the planner has a key', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 }));
    const environment = { OPENAI_API_KEY: 'fixture-key' };
    const signal = new AbortController().signal;
    const defaults = createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai']), environment, 'worker', fetcher);
    const optedIn = createGeneralImageLauncherBackend(
      generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--image-cost-micros', '500000']), environment, 'worker', fetcher);
    const pixels = encodeGeneralImagePixels(2, 1, Uint8Array.of(12, 21, 43, 255, 48, 49, 50, 255))!;
    const request = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'default-off', intentEpoch: 0,
      source: { id: 'source', role: 'source' as const, name: 'Photo', ...pixels },
      mask: null, prompt: 'Adjust the color.', maxCostMicros: 500_000,
    };

    await expect(defaults.imageEdit(request, signal)).rejects.toMatchObject({ kind: 'auth', dispatch: 'notSent' });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(optedIn.imageEdit(request, signal)).rejects.toMatchObject({ kind: 'rate', dispatch: 'sent' });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.openai.com/v1/images/edits', expect.objectContaining({ method: 'POST' }));
  });

  it('preserves a tighter explicit repair allowance in executable and unavailable backend policies', async () => {
    for(const plannerProvider of ['openai','gemini'] as const){
      const defaults=generalImageLauncherBackendConfiguration(['--planner-provider',plannerProvider]);
      const tighter=generalImageLauncherBackendConfiguration(['--planner-provider',plannerProvider,'--model-repair-calls','8']);
      expect(defaults.maxRepairCallsPerTask).toBe(24);expect(tighter.maxRepairCallsPerTask).toBe(8);
      for(const configuration of [defaults,tighter]){
        const backend=createGeneralImageLauncherBackend(configuration,{},'worker');
        const status=await backend.status(new AbortController().signal);
        expect(status.providerReady).toBe(false);expect(status.modelRouting.maxRepairCallsPerTask).toBe(configuration.maxRepairCallsPerTask);
      }
    }
  });
  it('selects Gemini planning independently of image service enablement', () => {
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'gemini', '--routine-model', 'gemini-4-argon', '--model-repair-calls', '12', '--model-concurrency', '2'])).toMatchObject({ plannerProvider: 'gemini', imageProvider: 'openai', imageCost: null, model: 'gemini-4-argon', maxRepairCallsPerTask: 12, maxConcurrentModelCalls: 2 });
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'gemini', '--image-provider', 'gemini', '--image-cost-micros', '1500000'])).toMatchObject({ plannerProvider: 'gemini', imageProvider: 'gemini', imageCost: 1500000 });
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--image-provider', 'none'])).toMatchObject({ plannerProvider: 'agy-cli', imageCost: null });
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--image-provider', 'none', '--image-cost-micros', '500000'])).toThrow();
  });

  it('turns agy images on only by name, without a price, a key or a network call', async () => {
    const alone = generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--image-provider', 'agy', '--image-cost-micros', '1500000']);
    expect(alone).toMatchObject({ imageProvider: 'agy', imageCost: 1 });
    expect(generalImageLauncherBackendConfiguration(['--image-providers', 'agy,gemini', '--image-cost-micros', '1500000'])).toMatchObject({ imageProviders: ['agy', 'gemini'], imageCost: 1_500_000 });
    expect(generalImageLauncherBackendConfiguration(['--image-providers', 'agy,gemini'])).toMatchObject({ imageCost: null });
    const environment = { get OPENAI_API_KEY(): never { throw new Error('Unselected credential accessed.'); }, get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); }, get GOOGLE_API_KEY(): never { throw new Error('Unselected credential accessed.'); } };
    const fetcher = vi.fn<typeof fetch>();
    const backend = createGeneralImageLauncherBackend({ ...alone, plannerProvider: 'agy-cli', plannerExecutable: '/nonexistent/agy' }, environment, 'worker-1', fetcher);
    expect((await backend.status(new AbortController().signal)).imageService).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('makes no agy pictures once the file with the person’s choice names something else', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-choice-')), agy = join(root, 'agy'), choice = join(root, 'engine-preferences.json');
    try {
      const script = '#!/bin/sh\n[ "$1" = --version ] && echo 1.6.4\nexit 0\n';
      await writeFile(agy, script); await chmod(agy, 0o700);
      const configuration = generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--image-provider', 'agy', '--agy-image-executable', agy,
        '--agy-image-executable-profile', `${String(script.length)}:${createHash('sha256').update(script).digest('hex')}:1.6.4`, '--agy-image-choice-file', choice]);
      expect(configuration).toMatchObject({ agyImageChoiceFile: choice });
      const backend = createGeneralImageLauncherBackend(configuration, { OPENAI_API_KEY: 'fixture' }, 'worker-1', vi.fn<typeof fetch>(async () => Response.json({ data: [] })));
      const service = async () => (await backend.status(new AbortController().signal)).imageService;
      await writeFile(choice, '{"pictures":"agy"}');
      expect(await service()).toMatchObject({ provider: 'agy' });
      expect(await backend.picturesInUse?.()).toEqual({ uses: ['agy'], holds: ['agy'] });
      await writeFile(choice, '{"pictures":"none"}');
      expect(await service()).toBeNull();
      expect(await backend.picturesInUse?.()).toEqual({ uses: [], holds: ['agy'] });
    } finally { await rm(root, { recursive: true, force: true }); }
    for (const bad of [['--image-provider', 'gemini', '--agy-image-choice-file', '/tmp/choice'], ['--image-provider', 'agy', '--agy-image-choice-file', 'choice']]) {
      expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', ...bad])).toThrow('--agy-image-choice-file');
    }
  });

  it('reports the picture services it holds, whoever gave it the keys, and never a key', async () => {
    const keys = { OPENAI_API_KEY: 'fixture-openai', GEMINI_API_KEY: 'fixture-gemini' };
    const report = async (args: string[], environment: Record<string, string> = keys) => {
      const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('A report calls nobody.'); });
      const said = await createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', ...args]), environment, 'worker-1', fetcher).picturesInUse?.();
      expect(fetcher).not.toHaveBeenCalled();
      expect(JSON.stringify(said)).not.toContain('fixture');
      return said;
    };
    const both = { uses: ['gemini', 'openai'], holds: ['gemini', 'openai'] }, nothing = { uses: [], holds: [] };
    expect(await report(['--image-providers', 'gemini,openai', '--image-cost-micros', '1500000'])).toEqual(both);
    expect(await report(['--image-providers', 'gemini,openai', '--image-cost-micros', '1500000'], { OPENAI_API_KEY: 'fixture-openai' })).toEqual({ uses: ['openai'], holds: ['openai'] });
    expect(await report(['--image-providers', 'gemini,openai', '--image-cost-micros', '1500000'], { GEMINI_API_KEY: 'fixture-gemini' })).toEqual({ uses: ['gemini'], holds: ['gemini'] });
    // The key does the thinking only.
    expect(await report(['--image-provider', 'none'])).toEqual(nothing);
    expect(await report([])).toEqual(nothing);
    // An agy whose version could not be read at the start has no approval, so none of its pictures are made either.
    expect(await report(['--image-provider', 'agy', '--agy-image-executable', process.execPath])).toEqual(nothing);
  });

  it('takes the agy for images from its own setting, whichever tool plans, and only with agy as an image service', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-images-')), agy = join(root, 'agy');
    try {
      const install = async (version: string) => {
        const script = `#!/bin/sh\n[ "$1" = --version ] && echo ${version}\nexit 0\n`;
        await writeFile(agy, script); await chmod(agy, 0o700);
        return `${String(script.length)}:${createHash('sha256').update(script).digest('hex')}:${version}`;
      };
      const profile = await install('1.6.4');
      const base = ['--planner-provider', 'openai', '--image-provider', 'agy', '--agy-image-executable', agy];
      const status = async (args: string[]) => (await createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(args), { OPENAI_API_KEY: 'fixture' }, 'worker-1', vi.fn<typeof fetch>(async () => Response.json({ data: [] })))
        .status(new AbortController().signal)).imageService;
      expect(await status([...base, '--agy-image-executable-profile', profile])).toMatchObject({ provider: 'agy' });
      // Without an approval the reviewed pin still refuses this build.
      expect(await status(base)).toBeNull();
      // An approval of the bytes is not enough: a version that was not tried is refused, also when the planner or critic names it.
      const untried = await install('1.7.0');
      expect(await status([...base, '--agy-image-executable-profile', untried])).toBeNull();
      const named = (side: string) => createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(['--planner-provider', side === 'planner' ? 'agy-cli' : 'openai', ...(side === 'critic' ? ['--critic-provider', 'agy-cli'] : []),
        '--image-provider', 'agy', `--${side}-executable`, agy, `--${side}-executable-profile`, untried]), { OPENAI_API_KEY: 'fixture' }, 'worker-1', vi.fn<typeof fetch>(async () => Response.json({ data: [] }))).status(new AbortController().signal);
      for (const side of ['planner', 'critic']) expect((await named(side)).imageService).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
    for (const bad of [['--image-provider', 'gemini', '--agy-image-executable', '/opt/agy'], ['--image-provider', 'none', '--agy-image-executable', '/opt/agy'], ['--image-provider', 'agy', '--agy-image-executable', 'agy']]) {
      expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', ...bad])).toThrow('--agy-image-executable');
    }
  });

  it('never picks agy images by itself, and starts them with no key session', async () => {
    const saved = ['--planner-provider', 'agy-cli'];
    const none = defaultEngineImageService(saved, { hasGeminiKey: false, hasOpenAIKey: false });
    expect(none).toEqual([...saved, '--image-provider', 'none']);
    expect(defaultEngineImageService(saved, { hasGeminiKey: true, hasOpenAIKey: true })).toEqual([...saved, '--image-providers', 'gemini,openai', '--image-cost-micros', '1500000']);
    const agy = [...saved, '--image-provider', 'agy'];
    expect(defaultEngineImageService(agy, { hasGeminiKey: true, hasOpenAIKey: true })).toEqual(agy);
    expect(defaultEngineImageService([...saved, '--image-providers', 'agy,gemini'], { hasGeminiKey: true, hasOpenAIKey: false })).toEqual([...saved, '--image-providers', 'agy,gemini', '--image-cost-micros', '1500000']);
    const loadClient = vi.fn(async () => ({ SESSION_CACHE_ONLY_PROTOCOL: 'ready-only-v1', getCachedSessionCredentials: ({ aliases }: { aliases: string[] }) => Object.fromEntries(aliases.map(alias => [alias, `${alias}-fixture`])) }));
    expect(await generalImageLauncherCredentials('photo-editor-session', generalImageLauncherBackendConfiguration(agy), {}, loadClient)).toEqual({});
    expect(loadClient).not.toHaveBeenCalled();
    expect(await generalImageLauncherCredentials('photo-editor-session', generalImageLauncherBackendConfiguration([...saved, '--image-providers', 'agy,gemini', '--image-cost-micros', '1500000']), {}, loadClient)).toEqual({ GEMINI_API_KEY: 'gemini-fixture' });
  });

  it('stays ready on the priced models and reports both newer ones when the Gemini list moves ahead', async () => {
    const names = ['gemini-4-carbon', 'gemini-5-carbon', 'gemini-nano-banana-3', 'gemini-nano-banana-4'];
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ models: names.map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) }));
    for (const recipient of [['--image-provider', 'gemini'], ['--image-providers', 'gemini,openai']]) {
      const configuration = generalImageLauncherBackendConfiguration(['--planner-provider', 'gemini', ...recipient, '--image-cost-micros', '1500000']);
      expect(await createGeneralImageLauncherBackend(configuration, { GEMINI_API_KEY: 'test-key' }, 'worker', fetcher).status(new AbortController().signal))
        .toMatchObject({ providerReady: true, model: 'gemini-4-carbon', imageService: { model: 'gemini-nano-banana-3' }, newerModels: ['gemini-5-carbon', 'gemini-nano-banana-4'] });
    }
    expect(fetcher.mock.calls.every(([url, init]) => String(url).includes('/v1/models?pageSize=') && init?.method !== 'POST')).toBe(true);
  });

  it('parses ordered image providers and validates the ceiling for every recipient', () => {
    expect(generalImageLauncherBackendConfiguration(['--image-providers', 'gemini, openai', '--image-cost-micros', '1500000']))
      .toMatchObject({ imageProvider: 'gemini', imageProviders: ['gemini', 'openai'], imageCost: 1500000 });
    for (const args of [
      ['--image-providers', 'gemini,'],
      ['--image-providers', 'gemini,gemini'],
      ['--image-providers', 'gemini,other'],
      ['--image-providers', 'gemini,openai', '--image-provider', 'gemini'],
      ['--image-providers', 'openai,gemini', '--image-cost-micros', '149999'],
    ]) expect(() => generalImageLauncherBackendConfiguration(args)).toThrow();
  });

  it.each([
    ['--planner-provider', 'other'], ['--planner-provider'], ['--image-provider', 'other'],
    ['--planner-provider', 'gemini', '--routine-model', 'gpt-6-luna'],
    ['--planner-provider', 'gemini', '--routine-model', 'gemini-unknown'],
    ['--planner-provider', 'gemini', '--image-cost-micros', '1000000'],
    ['--model-repair-calls', '25'], ['--model-concurrency', '9'], ['--image-cost-micros', 'NaN'],
  ])('refuses unsupported or invalid flags %j', (...args) => {
    expect(() => generalImageLauncherBackendConfiguration(args)).toThrow();
  });

  it('does not read the unselected OpenAI credential for Gemini planning without image sharing', async () => {
    const environment = { get OPENAI_API_KEY(): never { throw new Error('Unselected credential accessed.'); }, GEMINI_API_KEY: '' };
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('Offline configuration must not fetch.'); });
    const backend = createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(['--planner-provider', 'gemini']), environment, 'worker-1', fetcher);
    const status = await backend.status(new AbortController().signal);
    expect(status.provider).toBe('gemini');
    expect(status.modelRouting).toMatchObject({ plannerProvider: 'gemini', plannerAdapterRevision: 'gemini-generate-content-v1' });
    expect(status.imageService).toBeNull();
    expect(status.providerReady).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('selects a CLI planner with one flag, reads no credential for it, and reports that provider', async () => {
    const environment = { get OPENAI_API_KEY(): never { throw new Error('Unselected credential accessed.'); }, get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); }, get GOOGLE_API_KEY(): never { throw new Error('Unselected credential accessed.'); } };
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('A CLI planner must not fetch.'); });
    const claude = generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/nonexistent/claude', '--routine-model', 'claude-sonnet-5-5', '--model-repair-calls', '8']);
    expect(claude).toMatchObject({ plannerProvider: 'claude-cli', plannerExecutable: '/nonexistent/claude', imageCost: null, maxRepairCallsPerTask: 8 });
    const claudeStatus = await createGeneralImageLauncherBackend(claude, environment, 'worker-1', fetcher).status(new AbortController().signal);
    expect(claudeStatus.modelRouting).toMatchObject({ plannerProvider: 'claude-cli', plannerAdapterRevision: 'claude-cli-stream-json-v1', maxRepairCallsPerTask: 8, routine: { model: 'claude-sonnet-5-5' }, 'expert-critic': { model: 'claude-sonnet-5-5' } });
    expect(claudeStatus.providerReady).toBe(false);
    const codex = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli']);
    expect(codex).toMatchObject({ plannerProvider: 'codex-cli', imageCost: null });
    expect(codex.plannerExecutable).toBeUndefined();
    const codexStatus = await createGeneralImageLauncherBackend({ ...codex, plannerExecutable: '/nonexistent/codex' }, environment, 'worker-1', fetcher).status(new AbortController().signal);
    expect(codexStatus.modelRouting).toMatchObject({ plannerProvider: 'codex-cli', plannerAdapterRevision: 'codex-cli-exec-json-v1' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['--planner-provider', 'claude-cli'],
    ['--planner-provider', 'claude-cli', '--planner-executable', 'relative/claude'],
    ['--planner-provider', 'openai', '--planner-executable', '/usr/local/bin/claude'],
    ['--planner-provider', 'codex-cli', '--image-cost-micros', '1500000'],
  ])('refuses an incomplete or mismatched CLI planner selection %j', (...args) => {
    expect(() => generalImageLauncherBackendConfiguration(args)).toThrow();
  });

  it('takes a launch-approved executable profile for a CLI planner and refuses a malformed or misplaced one', () => {
    const sha = 'ab'.repeat(32);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-executable-profile', `323686048:${sha}`]).plannerExecutableProfile).toEqual({ bytes: 323686048, sha256: sha });
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--planner-executable-profile', `246642624:${sha}:codex-cli 0.163.0`]).plannerExecutableProfile).toEqual({ bytes: 246642624, sha256: sha, versionLine: 'codex-cli 0.163.0' });
    // The launcher marks a profile it read from the installed build at this start, so a later update can say that restarting helps.
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--planner-executable-profile', `${FOLLOWS_INSTALL_PREFIX}5:${sha}:1.6.2`]).plannerExecutableProfile).toEqual({ bytes: 5, sha256: sha, versionLine: '1.6.2', followsInstall: true });
    for (const args of [
      ['--planner-provider', 'openai', '--planner-executable-profile', `1:${sha}`],
      ['--planner-provider', 'codex-cli', '--planner-executable-profile', `246642624:${sha}`],
      ['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-executable-profile', `323686048:${sha}:claude 2.1.321`],
      ['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-executable-profile', `0:${sha}`],
      ['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-executable-profile', '323686048:nothex'],
    ]) expect(() => generalImageLauncherBackendConfiguration(args)).toThrow('--planner-executable-profile');
  });

  it('pairs a CLI planner with the Gemini full-frame focus-window dynamic-2K image service', async () => {
    const config = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000']);
    expect(config).toMatchObject({ plannerProvider: 'codex-cli', imageProvider: 'gemini', imageCost: 1500000 });
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ models: [{ name: 'models/gemini-nano-banana-2.1' }, { name: 'models/gemini-nano-banana-3' }] }), { status: 200 }));
    const backend = createGeneralImageLauncherBackend({ ...config, plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker-1', fetcher);
    const status = await backend.status(new AbortController().signal);
    expect(status.imageService).toEqual({
      provider: 'gemini',
      model: 'gemini-nano-banana-3',
      maxCostMicrosPerCall: 1_500_000,
      executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-nb3-v1-mask-remove-v1',
    });
    // A saved configuration that names 2.1 keeps 2.1 and its unchanged revision.
    const saved = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--gemini-image-model', 'nano-banana-2.1']);
    const savedBackend = createGeneralImageLauncherBackend({ ...saved, plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker-1', fetcher);
    expect((await savedBackend.status(new AbortController().signal)).imageService).toEqual({
      provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
    });
    // --gemini-regional-mask hard-mask opts Nano Banana 3 into the tagged mask, under its own revision.
    const masked = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--gemini-regional-mask', 'hard-mask']);
    const maskedBackend = createGeneralImageLauncherBackend({ ...masked, plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker-1', fetcher);
    expect((await maskedBackend.status(new AbortController().signal)).imageService?.executionRevision).toBe('gemini-image-jpeg-full-frame-auto-v4-nb3-v1-mask-v1');
    // --gemini-regional-mask envelope turns the default removal hard mask off, back to the plain Nano Banana 3 revision.
    const envelope = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--gemini-regional-mask', 'envelope']);
    const envelopeBackend = createGeneralImageLauncherBackend({ ...envelope, plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker-1', fetcher);
    expect((await envelopeBackend.status(new AbortController().signal)).imageService?.executionRevision).toBe('gemini-image-jpeg-full-frame-auto-v4-nb3-v1');
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000', '--gemini-regional-mask', 'always'])).toThrow('--gemini-regional-mask');
  });

  it('accepts the lower dual-provider ceiling', async () => {
    const args = ['--planner-provider', 'codex-cli', '--image-providers', 'gemini,openai'];
    const config = generalImageLauncherBackendConfiguration([...args, '--image-cost-micros', '500000']);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ models: [{ name: 'models/gemini-nano-banana-2.1' }, { name: 'models/gemini-nano-banana-3' }] }));
    const backend = createGeneralImageLauncherBackend(
      { ...config, plannerExecutable: '/nonexistent/codex' },
      { GEMINI_API_KEY: 'gemini-fixture', OPENAI_API_KEY: 'openai-fixture' }, 'worker', fetcher,
    );
    expect((await backend.status(new AbortController().signal)).imageService).toMatchObject({
      provider: 'gemini', maxCostMicrosPerCall: 500_000,
    });
    expect(() => generalImageLauncherBackendConfiguration([...args, '--image-cost-micros', '149999'])).toThrow('--image-cost-micros');
  });

  it('pairs a CLI planner with the standalone OpenAI image service without contacting either provider at status time', async () => {
    const config = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-provider', 'openai', '--image-cost-micros', '500000']);
    const fetcher = vi.fn<typeof fetch>();
    const environment = { OPENAI_API_KEY: 'local-test-key', get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); } };
    const backend = createGeneralImageLauncherBackend({ ...config, plannerExecutable: '/nonexistent/codex' }, environment, 'worker-1', fetcher);
    const status = await backend.status(new AbortController().signal);
    expect(status.modelRouting.plannerProvider).toBe('codex-cli');
    expect(status.imageService).toEqual({
      provider: 'openai',
      model: 'gpt-image-2.6-sunburst',
      maxCostMicrosPerCall: 500_000,
      executionRevision: 'openai-image-png-v6',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('advertises OpenAI only after the configured Gemini adapter receives HTTP 402', async () => {
    const config = generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--image-providers', 'gemini,openai', '--image-cost-micros', '1500000']);
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toContain('https://generativelanguage.googleapis.com/');
      return init?.method === 'POST'
        ? Response.json({ error: { code: 'payment_required' } }, { status: 402 })
        : Response.json({ models: [{ name: 'models/gemini-nano-banana-2.1' }, { name: 'models/gemini-nano-banana-3' }] });
    });
    const backend = createGeneralImageLauncherBackend({ ...config, plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'gemini-fixture', OPENAI_API_KEY: 'openai-fixture' }, 'worker', fetcher);
    const signal = new AbortController().signal;
    const before = await backend.status(signal);
    expect(before.imageService?.provider).toBe('gemini');
    if (!before.imageService) throw new Error('Expected configured image service');
    const pixels = encodeGeneralImagePixels(256, 256, new Uint8Array(256 * 256 * 4).fill(255))!;
    const source = { id: 'source', name: 'Photo', role: 'source' as const, ...pixels };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source, mask: null, prompt: 'Adjust color', imageService: before.imageService, maxCostMicros: 1_500_000 };
    await expect(backend.imageEdit(request, signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'sent' });
    expect(await backend.status(signal)).toMatchObject({ imageService: { provider: 'openai' }, imageProviderRefusal: { provider: 'gemini', reason: 'billing' } });
    await expect(backend.imageEdit(request, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('does not read the unselected Gemini credential for OpenAI planning', async () => {
    const environment = { OPENAI_API_KEY: '', get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); } };
    const backend = createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration(['--planner-provider', 'openai']), environment, 'worker-1');
    expect(await backend.status(new AbortController().signal)).toMatchObject({ provider: 'openai', providerReady: false, imageService: null });
  });

  it('refuses the retired --image-best-of and --image-original-reference flags', () => {
    const base = ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000'];
    expect(() => generalImageLauncherBackendConfiguration([...base, '--image-best-of', '2'])).toThrow();
    expect(() => generalImageLauncherBackendConfiguration([...base, '--image-original-reference', 'enabled'])).toThrow();
  });

  it('parses --model-service-tier default|fast and refuses unsupported values', () => {
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli']).modelServiceTier).toBeUndefined();
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--model-service-tier', 'default']).modelServiceTier).toBe('default');
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--model-service-tier', 'fast']).modelServiceTier).toBe('fast');
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--model-service-tier', 'ultrafast'])).toThrow('--model-service-tier');
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--model-service-tier'])).toThrow('--model-service-tier');
  });

  it('selects agy-cli with default executable and applies --planner-model across every route for claude-cli and agy-cli', async () => {
    const environment = {
      get OPENAI_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
      get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
      get GOOGLE_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
    };
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('A CLI planner must not fetch.'); });

    const agy = generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-carbon-high']);
    expect(agy).toMatchObject({ plannerProvider: 'agy-cli', model: 'gemini-4-carbon-high', imageCost: null });
    expect(agy.plannerExecutable).toBeUndefined();
    const agyStatus = await createGeneralImageLauncherBackend({ ...agy, plannerExecutable: '/nonexistent/agy' }, environment, 'worker-1', fetcher).status(new AbortController().signal);
    expect(agyStatus.modelRouting).toMatchObject({
      plannerProvider: 'agy-cli',
      plannerAdapterRevision: 'agy-cli-acp-v1',
      routine: { model: 'gemini-4-carbon-low' },
      repair: { model: 'gemini-4-carbon-low' },
      critic: { model: 'gemini-4-carbon-low' },
      'expert-critic': { model: 'gemini-4-carbon-low' },
    });

    const agyExplicit = generalImageLauncherBackendConfiguration([
      '--planner-provider', 'agy-cli',
      '--planner-model', 'gemini-4-carbon-high',
      '--critic-reasoning-effort', 'high',
    ]);
    const agyExplicitStatus = await createGeneralImageLauncherBackend({ ...agyExplicit, plannerExecutable: '/nonexistent/agy' }, environment, 'worker-1', fetcher).status(new AbortController().signal);
    expect(agyExplicitStatus.modelRouting).toMatchObject({
      routine: { model: 'gemini-4-carbon-low' },
      repair: { model: 'gemini-4-carbon-low' },
      critic: { model: 'gemini-4-carbon-high' },
      'expert-critic': { model: 'gemini-4-carbon-low' },
    });

    // Per-route effort flags work across all three CLI providers and reject unsupported efforts.
    expect(generalImageLauncherBackendConfiguration([
      '--planner-provider', 'codex-cli', '--routine-reasoning-effort', 'medium', '--critic-reasoning-effort', 'high',
    ]).reasoningEffort).toEqual({ routine: 'medium', critic: 'high' });
    expect(generalImageLauncherBackendConfiguration([
      '--planner-provider', 'claude-cli', '--planner-executable', '/nonexistent/claude', '--repair-reasoning-effort', 'high',
    ]).reasoningEffort).toEqual({ repair: 'high' });
    expect(generalImageLauncherBackendConfiguration([
      '--planner-provider', 'agy-cli', '--expert-critic-reasoning-effort', 'xhigh',
    ]).reasoningEffort).toEqual({ 'expert-critic': 'xhigh' });
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--routine-reasoning-effort', 'xhigh'])).toThrow();
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/nonexistent/claude', '--routine-reasoning-effort', 'none'])).toThrow();
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--routine-reasoning-effort', 'none'])).toThrow();

    const sha = 'cd'.repeat(32);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--planner-executable-profile', `227120336:${sha}:1.5.13`]).plannerExecutableProfile).toEqual({
      bytes: 227120336, sha256: sha, versionLine: '1.5.13',
    });
    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--planner-executable-profile', `227120336:${sha}`])).toThrow('--planner-executable-profile');

    const claudeOpus = generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/nonexistent/claude', '--planner-model', 'claude-opus-5-5']);
    const claudeStatus = await createGeneralImageLauncherBackend(claudeOpus, environment, 'worker-1', fetcher).status(new AbortController().signal);
    expect(claudeStatus.modelRouting).toMatchObject({
      plannerProvider: 'claude-cli',
      routine: { model: 'claude-opus-5-5' },
      repair: { model: 'claude-opus-5-5' },
      critic: { model: 'claude-opus-5-5' },
      'expert-critic': { model: 'claude-opus-5-5' },
    });

    expect(() => generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/nonexistent/claude', '--planner-model', 'claude-opus-5-5', '--routine-model', 'claude-fable-5-2'])).toThrow('Cannot set both');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('parses --planner-turn-timeout-sec for all CLI planner providers and refuses invalid or non-CLI usage', () => {
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli']).plannerTurnTimeoutSec).toBeUndefined();
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'codex-cli', '--planner-turn-timeout-sec', '600']).plannerTurnTimeoutSec).toBe(600);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--planner-turn-timeout-sec', '600']).plannerTurnTimeoutSec).toBe(600);
    expect(generalImageLauncherBackendConfiguration(['--planner-provider', 'claude-cli', '--planner-executable', '/opt/claude', '--planner-turn-timeout-sec', '600']).plannerTurnTimeoutSec).toBe(600);
    for (const bad of [
      ['--planner-provider', 'openai', '--planner-turn-timeout-sec', '600'],
      ['--planner-provider', 'gemini', '--planner-turn-timeout-sec', '600'],
      ['--planner-provider', 'codex-cli', '--planner-turn-timeout-sec', '9'],
      ['--planner-provider', 'codex-cli', '--planner-turn-timeout-sec', '901'],
      ['--planner-provider', 'agy-cli', '--planner-turn-timeout-sec', 'abc'],
    ]) {
      expect(() => generalImageLauncherBackendConfiguration(bad), bad.join(' ')).toThrow('--planner-turn-timeout-sec');
    }
  });

  it('supports --critic-provider and --critic-model across distinct providers and within the same provider without credential leaks', async () => {
    const cliEnv = {
      get OPENAI_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
      get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
      get GOOGLE_API_KEY(): never { throw new Error('Unselected credential accessed.'); },
    };
    const noFetch = vi.fn<typeof fetch>(async () => { throw new Error('CLI providers must not fetch.'); });

    // Hybrid CLI planner (codex-cli) + CLI critic (agy-cli): agy-cli as critic provider caps expert-critic at low effort.
    const hybrid = generalImageLauncherBackendConfiguration([
      '--planner-provider', 'codex-cli',
      '--planner-model', 'gpt-6.2-sol',
      '--model-service-tier', 'fast',
      '--critic-provider', 'agy-cli',
      '--critic-model', 'gemini-4-carbon',
      '--routine-reasoning-effort', 'low',
      '--expert-critic-reasoning-effort', 'high',
    ]);
    expect(hybrid).toMatchObject({
      plannerProvider: 'codex-cli',
      model: 'gpt-6.2-sol',
      modelServiceTier: 'fast',
      criticProvider: 'agy-cli',
      criticModel: 'gemini-4-carbon',
      reasoningEffort: { routine: 'low', 'expert-critic': 'high' },
    });
    const hybridBackend = createGeneralImageLauncherBackend(
      { ...hybrid, plannerExecutable: '/nonexistent/codex', criticExecutable: '/nonexistent/agy' },
      cliEnv,
      'worker-hybrid',
      noFetch,
    );
    const hybridStatus = await hybridBackend.status(new AbortController().signal);
    expect(hybridStatus.provider).toBe('codex-cli');
    expect(hybridStatus.model).toBe('gpt-6.2-sol');
    expect(hybridStatus.modelRouting).toMatchObject({
      plannerProvider: 'codex-cli',
      plannerAdapterRevision: 'codex-cli-exec-json-v1',
      routine: { model: 'gpt-6.2-sol', provider: 'codex-cli', adapterRevision: 'codex-cli-exec-json-v1' },
      repair: { model: 'gpt-6.2-sol', provider: 'codex-cli', adapterRevision: 'codex-cli-exec-json-v1' },
      critic: { model: 'gemini-4-carbon-low', provider: 'agy-cli', adapterRevision: 'agy-cli-acp-v1' },
      'expert-critic': { model: 'gemini-4-carbon-low', provider: 'agy-cli', adapterRevision: 'agy-cli-acp-v1' },
    });

    // Without explicit effort, --critic-provider agy-cli also resolves expert-critic to low (never medium).
    const hybridDefaultEffort = generalImageLauncherBackendConfiguration([
      '--planner-provider', 'codex-cli',
      '--planner-model', 'gpt-6.2-sol',
      '--critic-provider', 'agy-cli',
      '--critic-model', 'gemini-4-carbon',
    ]);
    const hybridDefaultStatus = await createGeneralImageLauncherBackend(
      { ...hybridDefaultEffort, plannerExecutable: '/nonexistent/codex', criticExecutable: '/nonexistent/agy' },
      cliEnv,
      'worker-hybrid-default',
      noFetch,
    ).status(new AbortController().signal);
    expect(hybridDefaultStatus.modelRouting).toMatchObject({
      critic: { model: 'gemini-4-carbon-low', provider: 'agy-cli' },
      'expert-critic': { model: 'gemini-4-carbon-low', provider: 'agy-cli' },
    });
    expect(noFetch).not.toHaveBeenCalled();

    // Same provider with distinct --critic-model keeps single-provider policy while using criticModel on critic routes.
    const sameProviderSplitModel = generalImageLauncherBackendConfiguration([
      '--planner-provider', 'codex-cli',
      '--planner-model', 'gpt-6.2-sol',
      '--critic-model', 'gpt-6.1-sol',
    ]);
    expect(sameProviderSplitModel).toMatchObject({
      plannerProvider: 'codex-cli',
      model: 'gpt-6.2-sol',
      criticModel: 'gpt-6.1-sol',
    });
    const sameStatus = await createGeneralImageLauncherBackend(
      { ...sameProviderSplitModel, plannerExecutable: '/nonexistent/codex' },
      cliEnv,
      'worker-same',
      noFetch,
    ).status(new AbortController().signal);
    expect(sameStatus.modelRouting).toMatchObject({
      plannerProvider: 'codex-cli',
      routine: { model: 'gpt-6.2-sol' },
      repair: { model: 'gpt-6.2-sol' },
      critic: { model: 'gpt-6.1-sol' },
      'expert-critic': { model: 'gpt-6.1-sol' },
    });
    expect(sameStatus.modelRouting.critic.provider).toBeUndefined();

    // Hybrid CLI planner + Gemini API critic reads only GEMINI_API_KEY and validates critic model pricing.
    const hybridApi = generalImageLauncherBackendConfiguration([
      '--planner-provider', 'codex-cli',
      '--critic-provider', 'gemini',
      '--critic-model', 'gemini-4-argon',
    ]);
    const apiEnv = {
      get OPENAI_API_KEY(): never { throw new Error('Unselected OpenAI credential accessed.'); },
      GEMINI_API_KEY: '',
    };
    const hybridApiStatus = await createGeneralImageLauncherBackend(
      { ...hybridApi, plannerExecutable: '/nonexistent/codex' },
      apiEnv,
      'worker-api',
      noFetch,
    ).status(new AbortController().signal);
    expect(hybridApiStatus.providerReady).toBe(false);
    expect(hybridApiStatus.modelRouting).toMatchObject({
      plannerProvider: 'codex-cli',
      routine: { provider: 'codex-cli' },
      critic: { provider: 'gemini', adapterRevision: 'gemini-generate-content-v1' },
      'expert-critic': { provider: 'gemini', adapterRevision: 'gemini-generate-content-v1' },
    });

    // Reject invalid critic flags, mismatched efforts, and unpriced critic models.
    const sha = 'ef'.repeat(32);
    for (const bad of [
      ['--planner-provider', 'codex-cli', '--critic-provider', 'other'],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'claude-cli'],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'claude-cli', '--critic-executable', 'relative/claude'],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'openai', '--critic-executable', '/opt/agy'],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'agy-cli', '--critic-executable-profile', `123:${sha}`],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'gemini', '--critic-model', 'gemini-unknown'],
      ['--planner-provider', 'codex-cli', '--critic-provider', 'agy-cli', '--critic-reasoning-effort', 'none'],
      ['--planner-provider', 'agy-cli', '--critic-provider', 'codex-cli', '--critic-reasoning-effort', 'xhigh'],
    ]) {
      expect(() => generalImageLauncherBackendConfiguration(bad), bad.join(' ')).toThrow();
    }
  });
});
