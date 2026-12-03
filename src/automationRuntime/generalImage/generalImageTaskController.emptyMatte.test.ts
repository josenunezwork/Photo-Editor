import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

it.each([false, true])('an empty protected draft reaches repair without becoming keepable (repaired: %s)', async repaired => {
  const size = { width: 64, height: 64 };
  const data = new Uint8Array(size.width * size.height * 4);
  const protectedMask = new Uint8Array(size.width * size.height);
  for (let i = 0; i < protectedMask.length; i++) {
    data.set([80 + i % 31, 90, 100, 255], i * 4);
    protectedMask[i] = i % size.width < 32 ? 255 : 0;
  }
  const original = data.slice();
  const full = new Uint8Array(protectedMask.length).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [
      { pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
      { pick: 2, id: 'protected', kind: 'product-subpart', label: 'Protected panel', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10000 } },
    ] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1, 2], listParts: () => ['photo', 'protected'],
    getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'photo') ? full : protectedMask };
  const adjustment = { id: 'lighten', kind: 'adjust', where: { pick: 2 }, protect: { pick: 2 },
    node: { type: 'exposure', params: { exposure: 0.5 } } } as const;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') return generalImageTestTurn(request, {
      kind: 'layer-program-plan', queries: [], pre: [adjustment], reframe: null, post: [],
      intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo while preserving the left panel.' }],
      summary: 'Lighten the photo.',
    });
    expect(request.layerProgram?.mode).toBe('repair');
    expect(request.layerProgram?.repair?.doubt).toMatchObject({ about: 'what', note: COPY.emptyEditArea });
    return generalImageTestTurn(request, repaired ? {
      kind: 'layer-program-repair', targetLayerId: 'lighten', queries: [], reframe: null,
      replacementLayers: [{ ...adjustment, where: { pick: 1 } }], summary: 'Edit the unprotected portion.',
    } : {
      kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: COPY.emptyEditArea,
      deliverBestDraft: true, summary: COPY.emptyEditArea,
    });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  const publish = vi.fn(port.publish);
  const controller = createGeneralImageTaskController(worker, { ...port, publish }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  let progressive = null as Uint8Array | null;
  const unsubscribe = controller.subscribe(() => {
    const partial = controller.getSnapshot().partialPreview;
    if (partial) progressive = decodeGeneralImagePixels(partial.pixels);
  });
  onTestFinished(unsubscribe);
  await controller.start({ goal: 'Lighten the photo while preserving the left panel.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
  expect(propose, JSON.stringify({ phase: controller.getSnapshot().phase, summary: controller.getSnapshot().summary, reason: controller.getSnapshot().terminalReason, program: controller.getSnapshot().layerProgram, verdict: controller.getSnapshot().layerProgramVerdict })).toHaveBeenCalledTimes(2);
  expect(worker.imageEdit).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(publish).not.toHaveBeenCalled();
  const snapshot = controller.getSnapshot();
  if (!repaired) {
    expect(snapshot.candidates).toHaveLength(0);
    expect(await controller.keep('human')).toMatchObject({ status: 'invalid' });
    expect(publish).not.toHaveBeenCalled();
  } else {
    expect(snapshot.candidates).toHaveLength(1);
    const candidate = snapshot.candidates[0]!;
    expect(decodeGeneralImagePixels(candidate.pixels)).toEqual(progressive);
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    expect(publish).toHaveBeenCalledOnce();
    const steps = publish.mock.calls[0]![0].frameKeep!.operationRaster!.programSteps!;
    const native = renderLayerProgramPublication({ ...size, data }, steps).after.data;
    expect(native).toEqual(progressive);
    for (let i = 0; i < protectedMask.length; i++) if (protectedMask[i]) {
      expect(native.subarray(i * 4, i * 4 + 4)).toEqual(original.subarray(i * 4, i * 4 + 4));
    }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(data).toEqual(original);
  }
  console.info('EMPTY_MATTE_FLOW', JSON.stringify({ repaired, repairCalls: 1, publications: publish.mock.calls.length }));
}, 30_000);
