import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageActiveRequest, GeneralImagePartialPreview, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// One local adjustment layer: its finished step arrives as a layer-step partial, and the critic turn that checks the
// staged draft names that draft on activeRequest. No image service, no paid call.
it('a layer step partial carries its layer and step, and the critic turn names the draft it checks', async () => {
  const size = { width: 48, height: 48 };
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < size.width * size.height; i++) data.set([70 + i % 29, 90, 110, 255], i * 4);
  const full = new Uint8Array(size.width * size.height).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [{ pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1], listParts: () => ['photo'], getMask: () => full };
  const criticRequests: (GeneralImageActiveRequest | null)[] = [];
  const plannerRequests: (GeneralImageActiveRequest | null)[] = [];
  let controller: ReturnType<typeof createGeneralImageTaskController> | null = null;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') {
      plannerRequests.push(controller!.getSnapshot().activeRequest);
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [],
        pre: [{ id: 'lighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.4 } } }],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo.' }],
        summary: 'Lighten the photo.',
      });
    }
    if (request.layerProgram?.mode === 'review' && request.role === 'critic') criticRequests.push(controller!.getSnapshot().activeRequest);
    return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'The photo is lighter.' });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  controller = createGeneralImageTaskController(worker, port, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => { controller?.dispose(); useEditorStore.getState().setDocument(null); });
  const partials: GeneralImagePartialPreview[] = [];
  const unsubscribe = controller.subscribe(() => {
    const partial = controller!.getSnapshot().partialPreview;
    if (partial && partials.at(-1) !== partial) partials.push(partial);
  });
  onTestFinished(unsubscribe);
  await controller.start({ goal: 'Lighten the photo.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });

  const snapshot = controller.getSnapshot();
  expect(partials.length, snapshot.summary).toBeGreaterThan(0);
  expect(partials[0]).toMatchObject({ origin: 'layer-step', layerId: 'lighten', index: 0, total: 1, stepIndex: 0, stepTotal: 1 });
  expect(snapshot.partialPreview).toBeNull();
  expect(snapshot.imageEditDispatch).toBeNull();
  expect(worker.imageEdit).not.toHaveBeenCalled();

  expect(snapshot.candidates.length).toBeGreaterThan(0);
  expect(criticRequests.length, JSON.stringify(propose.mock.calls.map(([request]) => [request.role, request.layerProgram?.mode]))).toBeGreaterThan(0);
  expect(criticRequests[0]).toMatchObject({ kind: 'critic', candidateId: snapshot.candidates[0]!.id });
  expect(plannerRequests[0]).toMatchObject({ kind: 'planner' });
  expect(plannerRequests[0]).not.toHaveProperty('candidateId');
}, 30_000);
