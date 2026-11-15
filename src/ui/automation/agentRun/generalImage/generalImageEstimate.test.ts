// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';
afterEach(() => { vi.resetModules(); sessionStorage.clear(); });
it('omits a made-up price and learns time and price only from completed worker usage reports', async () => {
  const { engineEstimate, recordEngineEstimate } = await import('./generalImageEstimate');
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  expect(engineEstimate(worker)).toEqual({ minutes: null, costMicros: null });
  expect(COPY.estimate(null, null)).toBe('Image engine · about a minute');
  const view = { taskId: 'task', phase: 'ready' as const, startedAt: 1000, imageCostMicros: 0, modelReceipts: [{ taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'test', reservedMicros: 150000, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 120000 } }] };
  recordEngineEstimate(worker, { ...view, phase: 'planning' }, 181000);
  expect(engineEstimate(worker).minutes).toBeNull();
  recordEngineEstimate(worker, view, 181000);
  expect(engineEstimate(worker)).toEqual({ minutes: 3, costMicros: 120000 });
  expect(COPY.estimate(3, 120000)).toBe('Image engine · about 3 minutes · about $0.12');
  recordEngineEstimate(worker, view, 999999);
  expect(engineEstimate(worker).minutes).toBe(3);
  expect(engineEstimate({ ...worker, model: 'different' }).costMicros).toBeNull();
});
it('does not turn a reserved allowance or an unreported image bill into an estimated price', async () => {
  const { engineEstimate, recordEngineEstimate } = await import('./generalImageEstimate');
  const worker = { provider: 'fixture', model: 'test', imageService: null };
  const view = { taskId: 'task', phase: 'ready' as const, startedAt: 1000, imageCostMicros: 0, modelCostMicros: 500000, modelReceipts: [{ taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'test', reservedMicros: 500000, usage: null }] };
  recordEngineEstimate(worker, view, 61000);
  expect(engineEstimate(worker)).toEqual({ minutes: 1, costMicros: null });
});
