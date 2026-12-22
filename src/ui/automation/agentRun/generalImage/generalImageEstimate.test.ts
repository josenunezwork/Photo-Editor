// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY, generalImagePhotoWorkStep } from './generalImageCanvasResultCopy';
import { generalImageLiveStage } from './generalImageStageTiming';
afterEach(() => { vi.resetModules(); sessionStorage.clear(); localStorage.clear(); });
it('omits a made-up price and learns time and price only from completed worker usage reports', async () => {
  const { engineEstimate, generalImageEstimate, recordEngineEstimate } = await import('./generalImageEstimate');
  const expectedEngineDurationLabel = (worker: Parameters<typeof generalImageEstimate>[0]) => generalImageEstimate(worker, 'other', 0);
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  expect(engineEstimate(worker)).toEqual({ minutes: null, costMicros: null });
  expect(expectedEngineDurationLabel(worker)).toBe(RESULT_COPY.expectedFirstRun);
  expect(COPY.estimate(null, null)).toBe(COPY.connected);
  const view = { taskId: 'task', phase: 'ready' as const, startedAt: 1000, imageCostMicros: 0, modelReceipts: [{ taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'test', reservedMicros: 150000, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 120000 } }] };
  recordEngineEstimate(worker, { ...view, phase: 'planning' }, 181000);
  expect(engineEstimate(worker).minutes).toBeNull();
  recordEngineEstimate(worker, view, 181000);
  expect(engineEstimate(worker)).toEqual({ minutes: 3, costMicros: 120000 });
  expect(expectedEngineDurationLabel(worker)).toBe('about\u00a03\u00a0min');
  expect(expectedEngineDurationLabel(null)).toBe(RESULT_COPY.expectedFirstRun);
  expect(COPY.estimate(3, 120000)).toBe('Image engine · about 3 minutes · about $0.12');
  recordEngineEstimate(worker, view, 999999);
  expect(engineEstimate(worker).minutes).toBe(3);
  expect(engineEstimate({ ...worker, model: 'different' }).costMicros).toBeNull();
  expect(expectedEngineDurationLabel({ ...worker, model: 'different' })).toBe(RESULT_COPY.expectedFirstRun);
});
it('does not turn a reserved allowance or an unreported image bill into an estimated price', async () => {
  const { engineEstimate, recordEngineEstimate } = await import('./generalImageEstimate');
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  const view = { taskId: 'task', phase: 'ready' as const, startedAt: 1000, imageCostMicros: 0, modelCostMicros: 500000, modelReceipts: [{ taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'test', reservedMicros: 500000, usage: null }] };
  recordEngineEstimate(worker, view, 61000);
  expect(engineEstimate(worker)).toEqual({ minutes: 1, costMicros: null });
});
it('gives the newest timing\'s worker estimate before a status reply names the worker', async () => {
  const { engineEstimate, lastWorkerEngineEstimate, recordEngineEstimate } = await import('./generalImageEstimate');
  expect(lastWorkerEngineEstimate()).toEqual({ minutes: null, costMicros: null });
  const older = { provider: 'fixture', model: 'older', imageService: null };
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  const view = { phase: 'ready' as const, startedAt: 1000, imageCostMicros: 0, modelReceipts: [] };
  recordEngineEstimate(older, { ...view, taskId: 'older' }, 601000);
  recordEngineEstimate(worker, { ...view, taskId: 'newer' }, 181000);
  expect(lastWorkerEngineEstimate()).toEqual(engineEstimate(worker));
  expect(lastWorkerEngineEstimate().minutes).toBe(3);
});
it('formats rolling on-photo expected duration labels from the shared estimate record without percentages', async () => {
  const { ENGINE_ESTIMATE_STORAGE_KEY, generalImageEstimate, formatExpectedEngineDuration, recordEngineEstimate } = await import('./generalImageEstimate');
  const expectedEngineDurationLabel = (worker: Parameters<typeof generalImageEstimate>[0]) => generalImageEstimate(worker, 'other', 0);
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  for (const [index, ms] of [32_000, 38_000, 78_000, 82_000, 86_000, 90_000, 94_000].entries()) {
    recordEngineEstimate(worker, { taskId: `task-${String(index)}`, phase: 'ready', startedAt: 1_000, imageCostMicros: 250_000, modelReceipts: [] }, 1_000 + ms);
  }
  expect(expectedEngineDurationLabel(worker)).toBe('about\u00a01\u00a0min\u00a020\u00a0s');
  expect(expectedEngineDurationLabel(worker)).not.toContain('%');
  expect(localStorage.getItem(ENGINE_ESTIMATE_STORAGE_KEY)).toBeTruthy();
  expect(formatExpectedEngineDuration([28_000, 32_000])).toBe('about\u00a030\u00a0s');
  expect(formatExpectedEngineDuration([58_000, 64_000])).toBe('about\u00a01\u00a0min');
  expect(formatExpectedEngineDuration([118_000, 122_000])).toBe('about\u00a02\u00a0min');
  expect(formatExpectedEngineDuration([50, 9_999_999])).toBe(RESULT_COPY.expectedFirstRun);
});
it('maps live engine activity to plain on-photo step words', () => {
  expect(RESULT_COPY.photoStep).toEqual({
    reading: 'Reading',
    planning: 'Planning',
    painting: 'Drafting',
    checking: 'Checking',
  });
  expect(generalImagePhotoWorkStep('planning', null, false)).toBe('reading');
  expect(generalImagePhotoWorkStep('planning', 'region', true)).toBe('reading');
  expect(generalImagePhotoWorkStep('planning', 'propose', true)).toBe('planning');
  expect(generalImagePhotoWorkStep('experimenting', 'image-edit', true)).toBe('painting');
  expect(generalImagePhotoWorkStep('experimenting', 'image-variants-select', true)).toBe('checking');
  expect(generalImagePhotoWorkStep('reviewing', 'propose', true)).toBe('checking');
});
it('names the running request on the photo the way the panel stage line does', () => {
  // A model check during an editing phase is checking; a new plan during a review phase is planning.
  expect(generalImagePhotoWorkStep('experimenting', 'critic', true)).toBe('checking');
  expect(generalImageLiveStage({ phase: 'experimenting', activeRequest: { kind: 'critic' } as never, imageVariantsPending: false })).toBe('checking');
  expect(generalImagePhotoWorkStep('reviewing', 'planner', true)).toBe('planning');
  expect(generalImageLiveStage({ phase: 'reviewing', activeRequest: { kind: 'planner' } as never, imageVariantsPending: false })).toBe('planning');
  expect(generalImagePhotoWorkStep('reviewing', 'experiment', true)).toBe('painting');
  expect(generalImagePhotoWorkStep('experimenting', 'experiment', true)).toBe('painting');
  expect(generalImagePhotoWorkStep('experimenting', null, true)).toBe('painting');
  expect(generalImagePhotoWorkStep('reviewing', null, true)).toBe('checking');
});

it('names a per-route usual time before this device has timed a request, and says so once a request runs past it', async () => {
  const { generalImageEstimate, engineEstimateRoute, recordEngineEstimate } = await import('./generalImageEstimate');
  const { GENERAL_IMAGE_ESTIMATE_COPY: ESTIMATE } = await import('./generalImageSetupCopy');
  const worker = { provider: 'fixture', model: 'route', imageService: null };
  expect(engineEstimateRoute('remove the cable', true)).toBe('removal');
  expect(engineEstimateRoute('make the mug blue', true)).toBe('paid-edit');
  expect(engineEstimateRoute('make the mug blue', false)).toBe('other');
  expect(generalImageEstimate(worker, 'removal', 5_000)).toBe(ESTIMATE.removalPrior);
  expect(generalImageEstimate(worker, 'paid-edit', 5_000)).toBe(ESTIMATE.paidEditPrior);
  expect(generalImageEstimate(worker, 'other', 5_000)).toBe(RESULT_COPY.expectedFirstRun);
  expect(generalImageEstimate(worker, 'removal', 121_000)).toBe(ESTIMATE.removalPrior);
  expect(generalImageEstimate(worker, 'removal', 301_000, 'planning')).toBe(ESTIMATE.overdue);
  expect(generalImageEstimate(worker, 'removal', 301_000, 'painting')).toBe(ESTIMATE.overdueImproving);
  expect(generalImageEstimate(worker, 'other', 900_000)).toBe(RESULT_COPY.expectedFirstRun);
  // This device's own timings replace the prior and set when "taking longer" starts.
  recordEngineEstimate(worker, { taskId: 'timed', phase: 'ready', startedAt: 1_000, imageCostMicros: 0, modelReceipts: [], goal: 'remove the cable' }, 41_000);
  expect(generalImageEstimate(worker, 'removal', 10_000)).toBe('about\u00a040\u00a0s');
  expect(generalImageEstimate(worker, 'removal', 51_000)).toBe(ESTIMATE.overdue);
  // A removal's timing says nothing about an edit of another kind, and the reverse.
  expect(generalImageEstimate(worker, 'paid-edit', 10_000)).toBe(ESTIMATE.paidEditPrior);
  recordEngineEstimate(worker, { taskId: 'edit', phase: 'ready', startedAt: 1_000, imageCostMicros: 0, modelReceipts: [], goal: 'make the mug blue' }, 11_000);
  expect(generalImageEstimate(worker, 'paid-edit', 5_000)).toBe('about\u00a010\u00a0s');
  expect(generalImageEstimate(worker, 'removal', 10_000)).toBe('about\u00a040\u00a0s');
  vi.resetModules();
  const reloaded = await import('./generalImageEstimate');
  expect(reloaded.generalImageEstimate(worker, 'removal', 10_000)).toBe('about\u00a040\u00a0s');
});
