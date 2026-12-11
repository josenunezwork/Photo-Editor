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
const toneFirst = 'Brighten the photo, then straighten the verticals.';
const cropGoal = 'Straighten the verticals, then crop to 201 × 151 pixels.';
const dropPerspective = 'Keep brightening without straightening the verticals.';
const reviseTone = 'Keep the existing frame and set a stronger exposure.';
const replaceCrop = 'Correct the perspective, then crop to 179 × 131 pixels.';
const cropSteer = { kind: 'perspective', width: 179, height: 131 } as const;
const regionalSteer = 'Brighten just the shelf and keep the corrected perspective.';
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

async function fixture({ selected = false, invalidTone = null }: { selected?: boolean; invalidTone?: 'missing' | 'regional' | 'wrong-side' | null } = {}) {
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
  const native = { width: raster.width, height: raster.height };
  const scene: LayerProgramWireScene = {
    native, working: size, backdrop: 'uncertain', subject: null, tilt: null,
    corners: [], logoReference: false, upscale: false, parts: [
      { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
      { id: 'shelf', kind: 'product', label: 'Shelf', reliable: true,
        box: { left: 2000, top: 2000, right: 8000, bottom: 8000 } },
    ],
  };
  const atlas: PartAtlas = {
    nativeSize: native, workingSize: size, getMask: () => new Uint8Array(size.width * size.height).fill(255),
    isReliable: () => true, listPicks: () => [], listParts: () => ['whole-photo'],
  };
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.role === 'critic') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'The requested edit is visible.' });
    if (request.layerProgram?.mode === 'diff') {
      const direction = request.layerProgram.steer?.direction;
      if (direction === replaceCrop) return generalImageTestTurn(request, {
        kind: 'layer-program-diff', queries: [], removeLayerIds: ['exposure'], upsertPre: [], upsertPost: [],
        keepReframe: false, reframe: cropSteer, intent: [cropReply.intent[0]], summary: 'Adjusted the perspective crop.',
      });
      const drop = direction === dropPerspective;
      return generalImageTestTurn(request, {
        kind: 'layer-program-diff', queries: [], removeLayerIds: [], upsertPre: [],
        upsertPost: [{ ...toneReply.post[0], where: { part: direction === regionalSteer ? 'shelf' : 'whole-photo' },
          node: { type: 'exposure', params: { exposure: drop ? 0.6 : 0.8 } } }],
        keepReframe: !drop, reframe: null, intent: [toneReply.intent[1]], summary: 'Adjusted the exposure.',
      });
    }
    if (request.goal === cropGoal) return generalImageTestTurn(request, cropReply);
    if (invalidTone === 'missing') return generalImageTestTurn(request, { ...toneReply, intent: toneReply.intent.slice(0, 1), post: [] });
    if (invalidTone === 'regional') return generalImageTestTurn(request, {
      ...toneReply, post: [{ ...toneReply.post[0], where: { part: 'shelf' } }],
    });
    if (request.goal === toneFirst || invalidTone === 'wrong-side') return generalImageTestTurn(request, {
      ...toneReply, intent: [...toneReply.intent].reverse(), pre: toneReply.post, post: [],
    });
    return generalImageTestTurn(request, toneReply);
  });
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
      goal: text, binding: capture.binding, sourceKey: capture.sourceKey, nativeSourceSize: native,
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
    { text: toneFirst, steps: ['adjust', 'frame'] },
    { text: cropGoal, steps: ['frame'] },
  ])('replays and publishes $text as one ordered edit', async ({ text, steps }) => {
    const { controller, worker, publish, start, originalDoc, raster, sourceHash } = await fixture();
    await start(text);
    const planner = worker.propose.mock.calls.filter(([request]) => request.role === 'planner');
    expect(planner).toHaveLength(1);
    const perspectiveCompound = text === cropGoal ? { kind: 'output-crop', width: 201, height: 151 }
      : { kind: 'tone', position: text === toneFirst ? 'pre' : 'post' };
    expect(parseGeneralImageModelRequest(planner[0]![0])).toMatchObject({ goal: text, layerProgram: { scene: { perspective: true, perspectiveCompound } } });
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

  const unsplit = [
    'Straighten the verticals and brighten the photo while preserving the label.',
    'Straighten the verticals and crop to 201 × 151 pixels, then crop to 151 × 201 pixels.',
  ];

  it.each<{ text: string; selected: boolean; summary?: string; maxModelCostMicros?: number }>([
    { text: 'Straighten the verticals but do not crop.', selected: false, summary: PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice },
    { text: goal, selected: true },
    ...unsplit.map(text => ({ text, selected: false, summary: PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination, maxModelCostMicros: 0 })),
  ])('refuses incompatible scope for $text (selection $selected)', async ({ text, selected, summary = PERSPECTIVE_STRAIGHTEN_COPY.scope, maxModelCostMicros }) => {
    const { controller, worker, publish, start, originalDoc, raster, sourceHash } = await fixture({ selected });
    await start(text, true, maxModelCostMicros);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary, candidates: [] });
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.status).not.toHaveBeenCalled();
    expect(await controller.keep('human')).toMatchObject({ status: 'invalid' });
    expect(publish).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(digest(raster.data)).toBe(sourceHash);
  });

  it.each(unsplit)('hands “%s” to the planner when the task has a model allowance', async text => {
    const { controller, worker, publish, start } = await fixture();
    await start(text);
    expect(worker.propose.mock.calls.filter(([request]) => request.role === 'planner')).toHaveLength(1);
    expect(controller.getSnapshot().summary).not.toBe(PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination);
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not call the planner without a model allowance', async () => {
    const { controller, worker, publish, start } = await fixture();
    await start(goal, false, 0);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: PERSPECTIVE_STRAIGHTEN_COPY.plannerRequired, candidates: [] });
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

  it('lets follow-ups retain and then remove perspective without reasserting the initial compound', async () => {
    const { controller, worker, publish, start, originalDoc } = await fixture();
    await start(goal);
    expect(controller.getSnapshot().layerProgram?.reframe).toEqual(perspective);
    for (const direction of [reviseTone, dropPerspective, reviseTone]) await controller.correct(direction);
    const diffs = worker.propose.mock.calls.map(([request]) => parseGeneralImageModelRequest(request)?.layerProgram)
      .filter(context => context?.mode === 'diff');
    expect(diffs).toHaveLength(3);
    expect(diffs.map(diff => diff?.currentProgram?.reframe)).toEqual([perspective, perspective, null]);
    expect(diffs.map(diff => diff?.scene.perspective)).toEqual([true, true, undefined]);
    for (const diff of diffs) expect(diff?.scene).not.toHaveProperty('perspectiveCompound');
    expect(controller.getSnapshot().layerProgram).toMatchObject({ reframe: null, post: [{ id: 'exposure' }] });
    expect(useEditorStore.getState().document).toBe(originalDoc);
    expect(publish).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
  });

  it('admits an explicit replacement compound using the follow-up dimensions', async () => {
    const { controller, worker, start } = await fixture();
    await start(goal);
    await controller.correct(replaceCrop);
    const diff = worker.propose.mock.calls.find(([request]) => request.layerProgram?.mode === 'diff')?.[0];
    expect(diff?.layerProgram?.scene.perspectiveCompound).toEqual({ kind: 'output-crop', width: 179, height: 131 });
    expect(controller.getSnapshot().layerProgram).toMatchObject({ reframe: cropSteer, pre: [], post: [] });
  });

  it('keeps the existing draft when a follow-up diff adds a regional edit to retained perspective', async () => {
    const { controller, worker, start, publish } = await fixture();
    await start(goal);
    const draftIds = controller.getSnapshot().candidates.map(draft => draft.id);
    expect(draftIds).toHaveLength(1);
    await controller.correct(regionalSteer);
    expect(worker.propose.mock.calls.filter(([request]) => request.layerProgram?.mode === 'diff')).toHaveLength(1);
    expect(controller.getSnapshot().candidates.map(draft => draft.id)).toEqual(draftIds);
    expect(controller.getSnapshot().layerProgram?.post).toMatchObject(toneReply.post);
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not substitute the old crop for an explicit full-view correction', async () => {
    const { controller, worker, start } = await fixture();
    await start(goal);
    const draftIds = controller.getSnapshot().candidates.map(draft => draft.id);
    expect(draftIds).toHaveLength(1);
    await controller.correct('Straighten the verticals without cropping, with transparent padding.');
    const diff = worker.propose.mock.calls.find(([request]) => request.layerProgram?.mode === 'diff')?.[0];
    expect(diff?.layerProgram?.scene).not.toHaveProperty('perspective');
    expect(controller.getSnapshot().candidates.map(draft => draft.id)).toEqual(draftIds);
  });

  it.each(['missing', 'regional', 'wrong-side'] as const)('refuses a reply with %s tone', async invalidTone => {
    const { controller, worker, publish, start } = await fixture({ invalidTone });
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
