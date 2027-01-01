import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { CAPS, deliver, LIMIT_MS, photo, row, rowsOf, SERVICES, shareIn, signal, TABLE, TABLE_FILES, type ServiceName, type TableFile } from './sentPhotoTable.testFixture';

describe('a marked area: the share of the photo that leaves decides whether the page asks', () => {
  it('walks every row of the table in exactly one file', () => {
    const files = Object.keys(TABLE_FILES) as TableFile[];
    const listed = (rows: typeof TABLE) => rows.map(entry => JSON.stringify(entry)).sort();
    expect(files.filter(file => !readFileSync(`scripts/generalImageWorker/${file}`, 'utf8').includes(`it.each(rowsOf('${file}'))(`))).toEqual([]);
    expect(listed(files.flatMap(rowsOf))).toEqual(listed(TABLE));
  });

  it('sends a smaller crop, unasked, where the usual window shows nearly the whole photo', async () => {
    for (const [name, size, mark, canvas] of [
      ['openai', [900, 600], 0.56, 300], ['gemini tagged mask', [900, 600], 0.56, 300],
      ['gemini tagged mask', [512, 512], 0.12, 0], ['gemini tagged mask', [513, 512], 0.12, 0], ['gemini tagged mask', [540, 540], 0.12, 0],
    ] as const) {
      const usual = await row(name, CAPS[1], size, mark, canvas, false), marked = await row(name, CAPS[1], size, mark, canvas, true);
      expect(usual.shown, usual.label).toBeGreaterThan(0.9);
      expect(marked.shown, marked.label).toBeLessThan(0.9);
      expect({ sent: marked.sent, asked: marked.asked }).toEqual({ sent: 1, asked: false });
    }
  }, LIMIT_MS);
});

describe('the same rule through a whole turn', () => {
  async function extendAndRemove(name: ServiceName, mark: number) {
    const { service, pictures } = await SERVICES[name](CAPS[1]);
    const { source, mask } = photo(900, 600, mark), imageService = await service.status(signal);
    const requests: GeneralImageServiceRequest[] = [];
    const worker: GeneralImageWorkerPort = {
      status: async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, markedPhoto: true,
        imageService: imageService!, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      }),
      propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'review' ? { kind: 'layer-program-review', findings: [], summary: 'Looks good.' } : {
        kind: 'layer-program-plan', queries: [], pre: [], summary: 'Extend and remove', intent: [{ id: 'int-1', say: 'Remove the red sticker', layerId: 'l-1' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: [242, 242, 242], expand: { left: 300, top: 300, right: 300, bottom: 300 } },
        post: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none', source: { generative: { prompt: 'Remove the red sticker', refs: [], kind: 'remove' } } }],
      }),
      experiment: async () => { throw new Error('unused'); }, cancel: async () => undefined,
      imageEdit: async request => { requests.push(request); await deliver(service, request); throw new Error('recorded'); },
    };
    const controller = createGeneralImageTaskController(worker, { capture: async () => { throw new Error('unused'); }, publish: async () => { throw new Error('unused'); } }, {
      createPreview: async (preview, assetId, role) => ({ assetId, role, width: preview.width, height: preview.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        candidateCount: 1, goal: 'Use the image model to extend the canvas and remove the red sticker', assets: [source, mask], areaEdit: true, areaOrigin: 'person',
        binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'photo-1', sharePreviews: true, maxImageCostMicros: 5_000_000, maxModelCostMicros: 5_000_000,
      });
      const asked = controller.getSnapshot().question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline, before = requests.length;
      if (asked) await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      return { asked, before, framed: requests[0]?.framedInput !== undefined, shown: Math.max(0, ...(await pictures()).map(shareIn)) };
    } finally { controller.dispose(); }
  }
  it.each(['openai', 'gemini tagged mask'] as const)('a removal on an extended canvas: %s', async name => {
    const crop = await extendAndRemove(name, 0.56);
    expect(crop).toMatchObject({ asked: false, framed: true });
    expect(crop.shown).toBeGreaterThan(0.2);
    expect(crop.shown).toBeLessThan(0.9);
    const nearlyAll = await extendAndRemove(name, 0.85);
    expect(nearlyAll).toMatchObject({ asked: true, before: 0, framed: true });
    expect(nearlyAll.shown).toBeGreaterThan(0.86);
  }, LIMIT_MS);
});
