import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:net';
import { GENERAL_IMAGE_GLASS_RELIGHT_FEATURE, GENERAL_IMAGE_GLASS_RELIGHT_HEADER } from '@/lib/automation/generalImage/glassContentsIntent';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageComputeRunner } from './service';
import { getGeneralImagePythonToolContext, GENERAL_IMAGE_MATTING_HELPER_REVISION as revision, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
const policy = { policyId: 'b'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'routine', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 } as const;
const payload: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5000000, planAllowed: true, goal: 'Restore color', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: true, imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 250000, executionRevision: 'fixture-v1' }, maxImageCostMicros: 250000, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1 };
const tools = { imageId: 'sha256:' + 'a'.repeat(64), matteForeground: { revision } };
let service: GeneralImageWorkerService | null = null;
afterEach(async () => { await service?.close(); service = null; });
describe('service-owned Python discovery', () => {
  it.each([null, tools, qualifiedGeneralImagePythonTools({ imageId: tools.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION })])('passes only exact final planner request context, tools=%s', async qualifiedTools => {
    const port = await new Promise<number>((resolve, reject) => { const server = createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const a = server.address(); if (!a || typeof a === 'string') throw Error('port'); server.close(() => resolve(a.port)); }); });
    const observed: unknown[] = [];
    const retained: GeneralImageModelRequest[] = [];
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: payload.imageService! }),
      propose: async request => { retained.push(request); observed.push(getGeneralImagePythonToolContext(request)); expect(getGeneralImagePythonToolContext({ ...request })).toBeNull(); return { proposal: { kind: 'plan', requirements: ['Restore color'], summary: 'Plan' }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } }; },
      imageEdit: vi.fn(),
    };
    const runner: GeneralImageComputeRunner = { available: async () => true, experiment: vi.fn(), cancel: async () => undefined, ...(qualifiedTools ? { qualifiedPythonTools: () => qualifiedTools } : {}) };
    service = createGeneralImageWorkerService({ backend, runner, port, origin: 'http://127.0.0.1:38481', token: 'a'.repeat(64) }); await service.listen();
    const status = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Origin: 'http://127.0.0.1:38481', Authorization: 'Bearer ' + 'a'.repeat(64) } });
    const relight = qualifiedTools && 'toolkitRevision' in qualifiedTools;
    expect(status.status).toBe(200);
    expect(status.headers.get(GENERAL_IMAGE_GLASS_RELIGHT_HEADER)).toBe(relight ? GENERAL_IMAGE_GLASS_RELIGHT_FEATURE : null);
    expect(status.headers.get('Access-Control-Expose-Headers')?.includes(GENERAL_IMAGE_GLASS_RELIGHT_HEADER)).toBe(Boolean(relight));
    expect(await status.json()).not.toHaveProperty('glassRelight');
    const response = await fetch(`http://127.0.0.1:${port}/v1/turn`, { method: 'POST', headers: { Origin: 'http://127.0.0.1:38481', Authorization: 'Bearer ' + 'a'.repeat(64), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect(response.status).toBe(200); expect(observed).toEqual([qualifiedTools]);
    const next = await fetch(`http://127.0.0.1:${port}/v1/turn`, { method: 'POST', headers: { Origin: 'http://127.0.0.1:38481', Authorization: 'Bearer ' + 'a'.repeat(64), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, intentEpoch: 1 }) });
    expect(next.status).toBe(200);
    expect(getGeneralImagePythonToolContext(retained[0]!)).toBeNull();
    expect(getGeneralImagePythonToolContext(retained[1]!)).toEqual(qualifiedTools);
  });
});
