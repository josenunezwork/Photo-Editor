import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

describe('General Image launcher recipient configuration', () => {
  it('preserves OpenAI defaults without enabling an image service', () => {
    expect(generalImageLauncherBackendConfiguration([])).toEqual({ plannerProvider: 'openai', imageProvider: 'openai', imageCost: null, model: undefined, maxRepairCallsPerTask: 24, maxConcurrentModelCalls: 4 });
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

  it('does not read the unselected Gemini credential for default OpenAI planning', async () => {
    const environment = { OPENAI_API_KEY: '', get GEMINI_API_KEY(): never { throw new Error('Unselected credential accessed.'); } };
    const backend = createGeneralImageLauncherBackend(generalImageLauncherBackendConfiguration([]), environment, 'worker-1');
    expect(await backend.status(new AbortController().signal)).toMatchObject({ provider: 'openai', providerReady: false, imageService: null });
  });
});
