import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { describe, expect, it } from 'vitest';

import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

describe('general image worker pairing service', () => {
  it('creates only a 64-hex fragment pairing URI', () => {
    const service: GeneralImageWorkerService = createGeneralImageWorkerService({ token: 'a'.repeat(64), backend: { status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'test', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 }, imageService: null }), propose: async request => ({ proposal: { kind: 'finish', outcome: 'unsupported', summary: 'x', unmet: [] }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: request.routing.route === 'routine' ? 'test' : 'repair', reservedMicros: 1000, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 10 } } }), imageEdit: async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'x', measurements: {}, chargedMicros: 1, costStatus: 'upper-bound' }) }, runner: { available: async () => true, experiment: async () => ({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'x', measurements: {} } }), cancel: async () => undefined } });
    expect(service.pairUri).toBe('http://127.0.0.1:48732#' + 'a'.repeat(64));
    expect(() => createGeneralImageWorkerService({ token: 'bad', backend: {} as never, runner: {} as never })).toThrow();
  });
});
