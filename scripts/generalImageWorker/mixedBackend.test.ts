import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageMixedBackend, type GeneralImageImageService } from './mixedBackend';
import type { GeneralImageWorkerBackend } from './service';

const descriptor = { provider: 'gemini', model: 'reviewed-model', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v1' } as const;
const plannerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'planner', maxCostMicrosPerCall: 1 }, repair: { model: 'repair', maxCostMicrosPerCall: 1 }, critic: { model: 'critic', maxCostMicrosPerCall: 1 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 1 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 }, imageService: { provider: 'openai', model: 'other', maxCostMicrosPerCall: 4, executionRevision: 'openai-image-png-v1' } } as const;
function fixture() {
  const planner: GeneralImageWorkerBackend = { status: vi.fn(async () => plannerStatus), propose: vi.fn(async () => { throw new Error('unused'); }), imageEdit: vi.fn(async () => { throw new Error('wrong recipient'); }) };
  const imageService: GeneralImageImageService = { status: vi.fn(async () => descriptor), imageEdit: vi.fn(async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'Edited', measurements: {}, chargedMicros: 1_500_000, costStatus: 'upper-bound' as const })) };
  return { planner, imageService, mixed: createGeneralImageMixedBackend({ planner, imageService }) };
}
describe('selected image service backend', () => {
  it('reports the selected image service alongside the existing planner and delegates only to it', async () => {
    const { planner, imageService, mixed } = fixture(); const signal = new AbortController().signal;
    expect(await mixed.status(signal)).toMatchObject({ provider: 'openai', model: 'planner', imageService: descriptor });
    await mixed.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Edit', source: { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, mask: null, maxCostMicros: 1_500_000 }, signal);
    expect(imageService.imageEdit).toHaveBeenCalledTimes(1); expect(planner.imageEdit).not.toHaveBeenCalled();
  });
  it('forwards representative selection only to the fixed planner', async () => {
    const { planner, imageService } = fixture(); const signal = new AbortController().signal;
    const result = { decision: null, receipt: { taskId: 'selection', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'planner', reservedMicros: 1, usage: null } };
    planner.selectRepresentative = vi.fn(async () => result);
    const mixed = createGeneralImageMixedBackend({ planner, imageService });
    const request = {} as Parameters<NonNullable<GeneralImageWorkerBackend['selectRepresentative']>>[0];
    expect(await mixed.selectRepresentative!(request, signal)).toBe(result);
    expect(planner.selectRepresentative).toHaveBeenCalledWith(request, signal);
    expect(imageService.imageEdit).not.toHaveBeenCalled();
  });
  it('keeps planner available when selected image service is unavailable without falling back', async () => {
    const { imageService, mixed, planner } = fixture();
    vi.mocked(imageService.status).mockRejectedValueOnce(new Error('unavailable'));
    expect(await mixed.status(new AbortController().signal)).toMatchObject({ providerReady: true, imageService: null });
    expect(planner.imageEdit).not.toHaveBeenCalled();
  });
  it('propagates caller cancellation during the image-service status lookup', async () => {
    const { imageService, mixed } = fixture(); const abort = new AbortController();
    vi.mocked(imageService.status).mockImplementationOnce(async () => { abort.abort(); throw new DOMException('cancelled', 'AbortError'); });
    await expect(mixed.status(abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

it('forwards numeric collection repair only to the selected planner', async () => {
  const { planner, imageService } = fixture();
  const result = { proposal: null, receipt: { taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'planner', reservedMicros: 1, usage: null } };
  planner.proposeCollectionRepair = vi.fn(async () => result);
  const mixed = createGeneralImageMixedBackend({ planner, imageService });
  const request = {} as Parameters<NonNullable<GeneralImageWorkerBackend['proposeCollectionRepair']>>[0];
  const signal = new AbortController().signal;
  expect(await mixed.proposeCollectionRepair!(request, signal, 123)).toBe(result);
  expect(planner.proposeCollectionRepair).toHaveBeenCalledWith(request, signal, 123);
  expect(imageService.imageEdit).not.toHaveBeenCalled();
});

it('reports sample selection only when the selected planner supports its fixed operation', async () => {
  const { planner, imageService } = fixture();
  const signal = new AbortController().signal;
  vi.mocked(planner.status).mockResolvedValue({ ...plannerStatus, collectionSelection: { version: 'general-image-collection-sample-trial-v1', ready: true } });
  const mixed = createGeneralImageMixedBackend({ planner, imageService });
  expect(await mixed.status(signal)).toMatchObject({ collectionSelection: { ready: false } });
  const result = { decision: { kind: 'uncertain' as const, chosenIndex: null, reason: 'Sample uncertainty' }, receipt: { taskId: 'sample', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'planner', reservedMicros: 1, usage: null } };
  planner.selectRepresentative = vi.fn(async () => result);
  const supported = createGeneralImageMixedBackend({ planner, imageService });
  expect(await supported.status(signal)).toMatchObject({ collectionSelection: { ready: true } });
  const request = { sampleContext: { kind: 'collection-sample' } } as Parameters<NonNullable<GeneralImageWorkerBackend['selectRepresentative']>>[0];
  expect(await supported.selectRepresentative!(request, signal)).toBe(result);
  expect(planner.selectRepresentative).toHaveBeenCalledWith(request, signal);
  expect(imageService.imageEdit).not.toHaveBeenCalled();
});

it('reports a newer image model only while Gemini is the image recipient, beside the planner\'s own', async () => {
  const { planner, imageService } = fixture();
  const signal = new AbortController().signal;
  vi.mocked(planner.status).mockResolvedValue({ ...plannerStatus, newerModels: ['gpt-7-sol'] });
  const status = (newer: string | null) => createGeneralImageMixedBackend({ planner, imageService, newerGeminiImageModel: () => newer }).status(signal);
  expect((await status('gemini-nano-banana-4')).newerModels).toEqual(['gpt-7-sol', 'gemini-nano-banana-4']);
  expect((await status(null)).newerModels).toEqual(['gpt-7-sol']);
  vi.mocked(imageService.status).mockResolvedValue({ ...descriptor, provider: 'openai' });
  expect((await status('gemini-nano-banana-4')).newerModels).toEqual(['gpt-7-sol']);
});
