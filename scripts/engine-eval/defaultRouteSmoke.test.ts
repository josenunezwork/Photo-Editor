import { describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { GeneralImageProviderBackend } from '../generalImageWorker/provider';
import { buildDefaultRouteSmokeRequest, runDefaultRouteLayerProgramSmoke } from './defaultRouteSmoke';

function makeMockBackend(overrides: Partial<GeneralImageProviderBackend> = {}): GeneralImageProviderBackend {
  return {
    async status() {
      return {
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'smoke-worker',
        runtime: 'ready',
        provider: 'codex-cli',
        model: 'gpt-6.2-sol',
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        providerReady: true,
        imageService: null,
      };
    },
    async propose(request) {
      expect(request.layerProgram?.mode).toBe('plan');
      expect(request.layerProgram?.scene.logoReference).toBe(true);
      expect(request.imageServicesAllowed).toBe(true);
      return {
        proposal: {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
          queries: [],
          pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Remove corner badge.',
        },
        receipt: {
          taskId: request.taskId,
          intentEpoch: 0,
          policyId: GENERAL_IMAGE_TEST_POLICY.policyId,
          route: 'routine',
          model: 'gpt-6.2-sol',
          reservedMicros: 1000,
          usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
        },
      };
    },
    async imageEdit() {
      throw new Error('Smoke must never invoke paid imageEdit.');
    },
    close: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('defaultRouteSmoke', () => {
  it('succeeds when the default route returns an admitted LayerProgram plan and closes the backend', async () => {
    const close = vi.fn(async () => undefined);
    const result = await runDefaultRouteLayerProgramSmoke({
      signal: AbortSignal.timeout(5000),
      createBackend: () => makeMockBackend({ close }),
    });
    expect(result).toMatchObject({ provider: 'codex-cli', model: 'gpt-6.2-sol', proposalKind: 'layer-program-plan' });
    expect(close).toHaveBeenCalledOnce();
  });

  it('fails fast with the refusal cause and diagnostic code on a strict-schema rejection', async () => {
    const close = vi.fn(async () => undefined);
    await expect(runDefaultRouteLayerProgramSmoke({
      signal: AbortSignal.timeout(5000),
      createBackend: () => makeMockBackend({
        close,
        async propose() {
          throw new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:process:schema-rejected:400', 'schema-rejected');
        },
      }),
    })).rejects.toThrow(/schema-rejected.*codex-cli:process:schema-rejected:400/);
    expect(close).toHaveBeenCalledOnce();
  });

  it('builds a smoke request with zero image spending and full strict scene capabilities', () => {
    const req = buildDefaultRouteSmokeRequest(GENERAL_IMAGE_TEST_POLICY.policyId, 10_000);
    expect(req.maxImageCostMicros).toBe(0);
    expect(req.layerProgram?.mode).toBe('plan');
    expect(req.layerProgram?.scene.logoReference).toBe(true);
    expect(req.layerProgram?.scene.generativeEditAvailable).toBe(true);
  });
});
