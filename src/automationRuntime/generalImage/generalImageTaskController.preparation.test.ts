import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort, type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { preparePixels } from '@/lib/automation/generalImage/pixelPreparation';

const preparation = vi.hoisted(() => ({ ready: null as null | (() => void), release: null as null | (() => void) }));
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => true, preparePixelsInWorker: async (input: Parameters<typeof preparePixels>[0]) => {
  if (input.kind === 'measure') {
    preparation.ready?.();
    await new Promise<void>(resolve => { preparation.release = resolve; });
  }
  return preparePixels(input);
} }));

describe('pending local candidate preparation', () => {
  it('cannot install a late candidate or publish after Stop', async () => {
    const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
    const candidate = { width: 1, height: 1, rgbaBase64: 'HhQK/w==' };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null })),
      propose: vi.fn(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit' })),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: candidate, report: { summary: 'Candidate', measurements: {} } })),
      imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, { createPreview: async (_pixels, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
    const measuring = new Promise<void>(resolve => { preparation.ready = resolve; });
    const running = controller.start({ goal: 'Local edit', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_500_000 });
    await measuring;
    controller.stop(); preparation.release?.(); await running;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
    expect(canvas.publish).not.toHaveBeenCalled();
    expect(worker.propose).toHaveBeenCalledOnce();
    controller.dispose(); preparation.ready = null; preparation.release = null;
  });
});
