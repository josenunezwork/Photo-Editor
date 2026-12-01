import { createHash } from 'node:crypto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { applyLayerReframe } from '@/lib/automation/generalImage/layerProgramRunner';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageCapture, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

const goal = 'Straighten the verticals and brighten the photo.';
const standalone = 'Straighten the verticals.';
const cropGoal = 'Straighten the verticals, then crop to 201 × 151 pixels.';
const perspective = { kind: 'perspective', width: 0, height: 0 } as const;

// Offline planner reply for the compound route. The labelled real scene used for
// the browser replay is development photo S31 in perspective-straighten-development.json.
const toneReply = {
  kind: 'layer-program-plan',
  queries: [],
  intent: [
    { id: 'verticals', layerId: 'reframe', say: standalone },
    { id: 'light', layerId: 'exposure', say: 'Brighten the photo.' },
  ],
  pre: [],
  reframe: perspective,
  post: [{ id: 'exposure', kind: 'adjust', where: { part: 'whole-photo' },
    node: { type: 'exposure', params: { exposure: 0.4 } } }],
  summary: 'Straightened the verticals and brightened the photo.',
} as const;

const cropReply = {
  kind: 'layer-program-plan',
  queries: [],
  intent: [{ id: 'verticals', layerId: 'reframe', say: cropGoal }],
  pre: [],
  reframe: { kind: 'perspective', width: 201, height: 151 },
  post: [],
  summary: 'Straightened the verticals and cropped to the requested size.',
} as const;

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function fixture({ selected = false, omitTone = false } = {}) {
  const raster = perspectiveRoomFixture();
  const sourceHash = digest(raster.data);
  const host = createLargeDocumentHost(raster.width, raster.height, raster.data);
  const signal = new AbortController().signal;
  const areaMask = new Float32Array(raster.width * raster.height);
  if (selected) areaMask.fill(1, raster.width * 8, raster.width * 16);
  const capture = (await host.port.capture(signal, selected
    ? { selection: 'editable', areaEdit: true, areaMask, providerTarget: { provider: 'python', candidateCount: 1 } }
    : { selection: 'ignore', providerTarget: null }))!;
  const size = { width: capture.asset.width, height: capture.asset.height };
  const scene: LayerProgramWireScene = {
    native: raster, working: size, backdrop: 'uncertain', subject: null, tilt: null,
    corners: [], logoReference: false, upscale: false, parts: [],
  };
  const atlas: PartAtlas = {
    nativeSize: raster, workingSize: size, getMask: () => new Uint8Array(size.width * size.height).fill(255),
    isReliable: () => true, listPicks: () => [], listParts: () => ['whole-photo'],
  };
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
    request.role === 'critic' ? { kind: 'layer-program-review', findings: [], summary: 'The requested edit is visible.' }
      : request.goal === cropGoal ? cropReply
        : omitTone ? { ...toneReply, intent: toneReply.intent.slice(0, 1), post: [] } : toneReply));
  const publish = vi.fn(host.port.publish);
  const status = vi.fn(async () => ({ ...candidateFixtureStatus, imageService: null, layerProgram: true as const }));
  const worker = { status, propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const controller = createGeneralImageTaskController(worker, { ...host.port, publish }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  const start = (text: string, sharePreviews = true, maxModelCostMicros = 400_000) => {
    const scoped: Partial<GeneralImageCapture> = selected ? capture : {};
    return controller.start({
      goal: text, binding: capture.binding, sourceKey: capture.sourceKey, nativeSourceSize: raster,
      assets: capture.selectionMask ? [capture.asset, capture.selectionMask] : [capture.asset],
      sharePreviews, maxImageCostMicros: 0, maxModelCostMicros,
      areaEdit: Boolean(scoped.areaEdit), areaOrigin: scoped.areaOrigin,
      canonicalRegion: scoped.canonicalRegion, canonicalRegionKey: scoped.canonicalRegionKey,
    });
  };
  return { ...host, controller, worker, publish, raster, sourceHash, start, capture };
}

describe('compound perspective planning', () => {
  it.each([
    { text: goal, steps: ['frame', 'adjust'] },
    { text: cropGoal, steps: ['frame'] },
  ])('replays and publishes $text as one ordered edit', async ({ text, steps }) => {
    const { controller, worker, publish, start, originalDoc, raster, sourceHash } = await fixture();
    await start(text);
    const planner = worker.propose.mock.calls.filter(([request]) => request.role === 'planner');
    expect(planner).toHaveLength(1);
    expect(parseGeneralImageModelRequest(planner[0]![0])).toMatchObject({ goal: text, layerProgram: { scene: { perspective: true } } });
    const draft = controller.getSnapshot();
    expect(draft.candidates, draft.summary).toHaveLength(1);
    expect(draft.layerProgram?.reframe).toEqual(text === cropGoal ? cropReply.reframe : perspective);
    const editor = useEditorStore.getState;
    expect(editor().history.undoStack).toHaveLength(0);
    expect(editor().document).toBe(originalDoc);
    expect(publish).not.toHaveBeenCalled();
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]![0].frameKeep?.operationRaster?.programSteps?.map(step => step.kind)).toEqual(steps);
    if (text === cropGoal) expect(editor().document).toMatchObject({ width: 201, height: 151 });
    expect(editor().history.undoStack).toHaveLength(1);
    editor().undo();
    expect(editor().document).toMatchObject(originalDoc);
    expect(digest(raster.data)).toBe(sourceHash);
    expect(editor().history.undoStack).toHaveLength(0);
    expect(worker.imageEdit).not.toHaveBeenCalled();
  });

  it.each([
    { text: 'Straighten the verticals but do not crop.', selected: false },
    { text: goal, selected: true },
    { text: 'Straighten the verticals and brighten the photo while preserving the label.', selected: false },
    { text: 'Straighten the verticals and crop to 201 × 151 pixels, then crop to 151 × 201 pixels.', selected: false },
  ])('refuses incompatible scope for $text (selection $selected)', async ({ text, selected }) => {
    const { controller, worker, publish, start, originalDoc, raster, sourceHash } = await fixture({ selected });
    await start(text);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope, candidates: [] });
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.status).not.toHaveBeenCalled();
    expect(await controller.keep('human')).toMatchObject({ status: 'invalid' });
    expect(publish).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(digest(raster.data)).toBe(sourceHash);
  });

  it('does not call the planner without a model allowance', async () => {
    const { controller, worker, publish, start } = await fixture();
    await start(goal, false, 0);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [] });
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.status).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps the existing preview-sharing boundary for a blind plan', async () => {
    const { worker, start } = await fixture();
    await start(goal, false);
    const planner = worker.propose.mock.calls.filter(([request]) => request.role === 'planner');
    expect(planner).toHaveLength(1);
    expect(parseGeneralImageModelRequest(planner[0]![0])).toMatchObject({ goal, shareEvidence: false, previews: [] });
  });

  it('refuses a reply that drops the requested tone change', async () => {
    const { controller, worker, publish, start } = await fixture({ omitTone: true });
    await start(goal);
    expect(worker.propose).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().candidates).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
  });

  it('preserves the standalone preview and native raster from main', async () => {
    const { controller, worker, raster, start } = await fixture();
    await start(standalone);
    const view = controller.getSnapshot();
    const draft = view.candidates[0]!;
    const native = applyLayerReframe(raster, perspective, null, 'native-keep').raster;
    expect(worker.propose).not.toHaveBeenCalled();
    expect(draft, view.summary).toBeDefined();
    expect([digest(decodeGeneralImagePixels(draft.pixels)!), digest(native.data)]).toMatchInlineSnapshot(`
      [
        "0f9b240a60ae82262e059388984d433b718c9bc7bfb493687d16fef240f4ffb6",
        "0f9b240a60ae82262e059388984d433b718c9bc7bfb493687d16fef240f4ffb6",
      ]
    `);
  });
});
