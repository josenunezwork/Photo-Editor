import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { SCENE_STAGING_COPY } from '@/lib/automation/generalImage/sceneStagingRequest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

function fixture() {
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const,
      provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null })),
    propose: vi.fn(), imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => {}),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, assignment: null, unconfirmed: [] })),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'cancelled' as const })) });
  const rgba = new Uint8Array(64 * 48 * 4).fill(200);
  const source = { id: 'source', role: 'source' as const, name: 'Photo', ...encodeGeneralImagePixels(64, 48, rgba)! };
  const start = (goal: string) => controller.start({ goal, assets: [source], sourceKey: null, binding: { documentId: 'photo', revision: 1, generation: 1 },
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_500_000 });
  return { controller, worker, start };
}

describe('scene staging refusal at admission', () => {
  it.each(['Place the product in a kitchen scene', 'put this on a kitchen counter', 'Place it in a living room scene'])(
    'refuses %j with no worker or planner call', async goal => {
      const { controller, worker, start } = fixture();
      const began = performance.now();
      await start(goal);
      expect(performance.now() - began).toBeLessThan(2000);
      expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: SCENE_STAGING_COPY.unsupported, candidates: [], modelCalls: 0, modelCostMicros: 0 });
      controller.dispose();
      for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
    });

  it.each(['Replace the background with pure white.', 'Make the background black.'])('still admits %j', async goal => {
    const { controller, start } = fixture();
    await start(goal);
    expect(controller.getSnapshot().phase).not.toBe('unsupported');
    expect(controller.getSnapshot().summary).not.toBe(SCENE_STAGING_COPY.unsupported);
    controller.dispose();
  });
});
