import { describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoute, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createCodexCliRoutingPolicy } from './codexCliProvider';
import { createAgyCliRoutingPolicy } from './agyCliProvider';
import { createGeneralImageHybridBackend } from './hybridBackend';
import { matchesProviderRoutingPolicy } from './policyIdentity';
import type { GeneralImageProviderBackend } from './provider';

function makeRequest(
  policyId: string,
  role: 'planner' | 'critic',
  route: GeneralImageModelRoute,
): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task-hybrid-1',
    intentEpoch: 0,
    role,
    routingPolicyId: policyId,
    routing: { route, reason: route === 'routine' ? 'routine' : route === 'repair' ? 'candidate-revision' : route === 'critic' ? 'critic' : 'uncertain-review' },
    maxModelCostMicros: 5_000_000,
    planAllowed: role === 'planner',
    goal: 'Clean badge',
    assets: [{ id: 'source', name: 'source', role: 'source', width: 32, height: 32 }],
    journal: [],
    previews: [],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    imageServicesAllowed: false,
    maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: 'Clean badge', status: 'open' }],
    step: 1,
  };
}

describe('hybrid planner + critic model backend', () => {
  it('starts both providers, composes a 4-route policy naming each route provider, routes turns without cloning requests, and stamps per-provider receipts', async () => {
    const plannerPolicy = createCodexCliRoutingPolicy({ routes: { routine: { model: 'gpt-6.2-sol' }, repair: { model: 'gpt-6.2-sol' } } });
    const criticPolicy = createAgyCliRoutingPolicy({ routes: { critic: { model: 'gemini-4-carbon' }, 'expert-critic': { model: 'gemini-4-carbon' } } });
    const weakContext = new WeakMap<GeneralImageModelRequest, string>();
    const plannerReceived: GeneralImageModelRequest[] = [];
    const criticReceived: GeneralImageModelRequest[] = [];

    const plannerStatus: GeneralImageWorkerStatus = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-hybrid',
      runtime: 'ready',
      provider: 'codex-cli',
      model: plannerPolicy.routine.model,
      providerReady: true,
      modelRouting: plannerPolicy,
      imageService: null,
    };
    const criticStatus: GeneralImageWorkerStatus = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-hybrid',
      runtime: 'ready',
      provider: 'agy-cli',
      model: criticPolicy.routine.model,
      providerReady: true,
      modelRouting: criticPolicy,
      imageService: null,
    };

    const planner: GeneralImageProviderBackend = {
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => plannerStatus),
      propose: vi.fn<GeneralImageProviderBackend['propose']>(async request => {
        expect(matchesProviderRoutingPolicy(request, plannerPolicy.policyId)).toBe(true);
        expect(weakContext.get(request)).toBe('bound-planner');
        plannerReceived.push(request);
        return {
          proposal: { kind: 'finish', outcome: 'complete', summary: 'Planned', unmet: [] },
          receipt: {
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            policyId: plannerPolicy.policyId,
            route: request.routing.route,
            model: plannerPolicy[request.routing.route].model,
            reservedMicros: plannerPolicy[request.routing.route].maxCostMicrosPerCall,
            usage: { inputTokens: 500, outputTokens: 50, cachedInputTokens: 100, cacheWriteTokens: 0, estimatedCostMicros: 0 },
          },
        };
      }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
      close: vi.fn(async () => undefined),
    };
    const critic: GeneralImageProviderBackend = {
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => criticStatus),
      propose: vi.fn<GeneralImageProviderBackend['propose']>(async request => {
        expect(matchesProviderRoutingPolicy(request, criticPolicy.policyId)).toBe(true);
        expect(weakContext.get(request)).toBe('bound-critic');
        criticReceived.push(request);
        return {
          proposal: { kind: 'critique', verdict: 'accept', summary: 'Clean', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] },
          receipt: {
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            policyId: criticPolicy.policyId,
            route: request.routing.route,
            model: criticPolicy[request.routing.route].model,
            reservedMicros: criticPolicy[request.routing.route].maxCostMicrosPerCall,
            usage: { inputTokens: 1200, outputTokens: 90, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
          },
        };
      }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
      close: vi.fn(async () => undefined),
    };

    const hybrid = createGeneralImageHybridBackend({ planner, critic });
    const signal = new AbortController().signal;
    const status = await hybrid.status(signal);
    expect(planner.status).toHaveBeenCalledTimes(1);
    expect(critic.status).toHaveBeenCalledTimes(1);
    expect(status.provider).toBe('codex-cli');
    expect(status.model).toBe('gpt-6.2-sol');
    expect(status.providerReady).toBe(true);
    expect(status.modelRouting).toMatchObject({
      plannerProvider: 'codex-cli',
      plannerAdapterRevision: 'codex-cli-exec-json-v1',
      routine: { model: 'gpt-6.2-sol', provider: 'codex-cli', adapterRevision: 'codex-cli-exec-json-v1' },
      repair: { model: 'gpt-6.2-sol', provider: 'codex-cli', adapterRevision: 'codex-cli-exec-json-v1' },
      critic: { model: 'gemini-4-carbon-low', provider: 'agy-cli', adapterRevision: 'agy-cli-acp-v1' },
      'expert-critic': { model: 'gemini-4-carbon-low', provider: 'agy-cli', adapterRevision: 'agy-cli-acp-v1' },
    });
    expect(status.modelRouting.policyId).not.toBe(plannerPolicy.policyId);
    expect(status.modelRouting.policyId).not.toBe(criticPolicy.policyId);

    const routineReq = makeRequest(status.modelRouting.policyId, 'planner', 'routine');
    const repairReq = makeRequest(status.modelRouting.policyId, 'planner', 'repair');
    const criticReq = makeRequest(status.modelRouting.policyId, 'critic', 'critic');
    const expertReq = makeRequest(status.modelRouting.policyId, 'critic', 'expert-critic');
    weakContext.set(routineReq, 'bound-planner');
    weakContext.set(repairReq, 'bound-planner');
    weakContext.set(criticReq, 'bound-critic');
    weakContext.set(expertReq, 'bound-critic');

    const routineRes = await hybrid.propose(routineReq, signal);
    const repairRes = await hybrid.propose(repairReq, signal);
    const criticRes = await hybrid.propose(criticReq, signal);
    const expertRes = await hybrid.propose(expertReq, signal);

    expect(plannerReceived).toEqual([routineReq, repairReq]);
    expect(criticReceived).toEqual([criticReq, expertReq]);
    expect(routineRes.receipt).toMatchObject({ policyId: status.modelRouting.policyId, route: 'routine', provider: 'codex-cli', model: 'gpt-6.2-sol' });
    expect(repairRes.receipt).toMatchObject({ policyId: status.modelRouting.policyId, route: 'repair', provider: 'codex-cli', model: 'gpt-6.2-sol' });
    expect(criticRes.receipt).toMatchObject({ policyId: status.modelRouting.policyId, route: 'critic', provider: 'agy-cli', model: 'gemini-4-carbon-low' });
    expect(expertRes.receipt).toMatchObject({ policyId: status.modelRouting.policyId, route: 'expert-critic', provider: 'agy-cli', model: 'gemini-4-carbon-low' });

    await hybrid.close?.();
    expect(planner.close).toHaveBeenCalledTimes(1);
    expect(critic.close).toHaveBeenCalledTimes(1);
  });

  it('fails closed when either provider is not ready, refuses mismatched policy/role, and re-stamps receipts on model turn errors', async () => {
    const plannerPolicy = createCodexCliRoutingPolicy();
    const criticPolicy = createAgyCliRoutingPolicy();
    let criticReady = false;

    const planner: GeneralImageProviderBackend = {
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'w', runtime: 'ready', provider: 'codex-cli',
        model: plannerPolicy.routine.model, providerReady: true, modelRouting: plannerPolicy, imageService: null,
      })),
      propose: vi.fn<GeneralImageProviderBackend['propose']>(async () => { throw new Error('unused'); }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
    };
    const critic: GeneralImageProviderBackend = {
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'w', runtime: 'ready', provider: 'agy-cli',
        model: criticPolicy.routine.model, providerReady: criticReady, modelRouting: criticPolicy, imageService: null,
      })),
      propose: vi.fn<GeneralImageProviderBackend['propose']>(async request => {
        throw new GeneralImageModelTurnError(
          'invalid-json',
          {
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            policyId: criticPolicy.policyId,
            route: request.routing.route,
            model: criticPolicy[request.routing.route].model,
            reservedMicros: criticPolicy[request.routing.route].maxCostMicrosPerCall,
            usage: null,
          },
          'agy-cli:invalid-json',
        );
      }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
    };

    const hybrid = createGeneralImageHybridBackend({ planner, critic });
    const signal = new AbortController().signal;
    expect((await hybrid.status(signal)).providerReady).toBe(false);

    criticReady = true;
    const readyStatus = await hybrid.status(signal);
    expect(readyStatus.providerReady).toBe(true);

    // Mismatched routingPolicyId is refused before calling either provider.
    await expect(hybrid.propose(makeRequest('f'.repeat(64), 'critic', 'critic'), signal)).rejects.toMatchObject({ reason: 'provider-refused' });
    expect(critic.propose).not.toHaveBeenCalled();

    // Error receipts are re-stamped with hybrid policyId and critic provider.
    await expect(hybrid.propose(makeRequest(readyStatus.modelRouting.policyId, 'critic', 'critic'), signal)).rejects.toMatchObject({
      reason: 'invalid-json',
      receipt: {
        policyId: readyStatus.modelRouting.policyId,
        route: 'critic',
        provider: 'agy-cli',
        model: criticPolicy.critic.model,
      },
    });
  });

  it('reports the critic\'s provider state when the planner has none, and the planner\'s first when both do', async () => {
    const plannerPolicy = createCodexCliRoutingPolicy();
    const criticPolicy = createAgyCliRoutingPolicy();
    const status = (provider: string, modelRouting: typeof plannerPolicy, providerState?: GeneralImageWorkerStatus['providerState']): GeneralImageWorkerStatus => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-hybrid', runtime: 'ready', provider, model: modelRouting.routine.model,
      providerReady: true, modelRouting, imageService: null, ...(providerState ? { providerState } : {}),
    });
    const backendOf = (value: GeneralImageWorkerStatus): GeneralImageProviderBackend => ({
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => value),
      propose: vi.fn(async () => { throw new Error('unused'); }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
    });
    const quota = { kind: 'quota' as const, since: 1_000 };
    const criticOnly = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy)),
      critic: backendOf(status('agy-cli', criticPolicy, quota)),
    }).status(new AbortController().signal);
    expect(criticOnly.providerState).toEqual(quota);
    expect(criticOnly.providerReady).toBe(true);
    const both = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy, { kind: 'signed-out', since: 5 })),
      critic: backendOf(status('agy-cli', criticPolicy, quota)),
    }).status(new AbortController().signal);
    expect(both.providerState).toEqual({ kind: 'signed-out', since: 5 });
    const neither = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy)),
      critic: backendOf(status('agy-cli', criticPolicy)),
    }).status(new AbortController().signal);
    expect(neither).not.toHaveProperty('providerState');
    expect(neither).not.toHaveProperty('newerModels');
    const newer = await createGeneralImageHybridBackend({
      planner: backendOf({ ...status('codex-cli', plannerPolicy), newerModels: ['gpt-7-sol'] }),
      critic: backendOf({ ...status('agy-cli', criticPolicy), newerModels: ['gpt-7-sol', 'gemini-5-carbon'] }),
    }).status(new AbortController().signal);
    expect(newer.newerModels).toEqual(['gpt-7-sol', 'gemini-5-carbon']);
  });

  it('reports only an unready side\'s provider state when the hybrid is not ready', async () => {
    const plannerPolicy = createCodexCliRoutingPolicy();
    const criticPolicy = createAgyCliRoutingPolicy();
    const status = (provider: string, modelRouting: typeof plannerPolicy, providerReady: boolean, providerState?: GeneralImageWorkerStatus['providerState']): GeneralImageWorkerStatus => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-hybrid', runtime: 'ready', provider, model: modelRouting.routine.model,
      providerReady, modelRouting, imageService: null, ...(providerState ? { providerState } : {}),
    });
    const backendOf = (value: GeneralImageWorkerStatus): GeneralImageProviderBackend => ({
      status: vi.fn<GeneralImageProviderBackend['status']>(async () => value),
      propose: vi.fn(async () => { throw new Error('unused'); }),
      imageEdit: vi.fn(async () => { throw new Error('unused'); }),
    });
    const rateLimited = { kind: 'rate-limited' as const, since: 1_000 };
    const halted = { kind: 'halted' as const, since: 2_000, until: 62_000 };
    const criticHalted = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy, true, rateLimited)),
      critic: backendOf(status('agy-cli', criticPolicy, false, halted)),
    }).status(new AbortController().signal);
    expect(criticHalted.providerReady).toBe(false);
    expect(criticHalted.providerState).toEqual(halted);
    const criticMissing = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy, true, rateLimited)),
      critic: backendOf(status('agy-cli', criticPolicy, false)),
    }).status(new AbortController().signal);
    expect(criticMissing.providerReady).toBe(false);
    expect(criticMissing).not.toHaveProperty('providerState');
    const plannerHalted = await createGeneralImageHybridBackend({
      planner: backendOf(status('codex-cli', plannerPolicy, false, halted)),
      critic: backendOf(status('agy-cli', criticPolicy, true, rateLimited)),
    }).status(new AbortController().signal);
    expect(plannerHalted.providerState).toEqual(halted);
  });
});
