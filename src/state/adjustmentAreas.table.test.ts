import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdjustmentNode, createNewAdjustmentNode } from '@/engine/ops/registry';
import type { OpPreset } from '@/engine/ops/presets';
import { buildPortableLookDocumentV1, buildDocumentGeometryDocumentV1, buildResizedCanvasDocumentV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { executeMintedRecipeStep } from '@/lib/automation/recipe/mintedSteps';
import { planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { buildLutEffect } from '@/lib/layer/lutEffect';
import { frameSizeMap, layerSetFrame, layerSetTarget, mappedLayer, mappedLayerSet, mirrorMap, rotationMap, translationMap, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { menuEffectPreviewBinding } from '@/lib/shell/menuEffectPreview';
import { createLookPresetPreview, documentForLookPresetPreview } from '@/lib/shell/lookPresetPreview';
import { repeatLastFilter, subscribeLastAppliedFilter } from '@/lib/shell/repeatLastFilter';
import { planPointTextSourceV1 } from '@/lib/text/pointTextSourcePlan';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { addAdjustments, adjustmentAreaSelection, composeHomography, layerUnitMap } from '@/model/AdjustmentArea';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';
import { createDocument, type Document } from '@/model/Document';
import { applyHomography, invertHomography } from '@/lib/homography';
import { agentLayerTransformAfterDocumentV1 } from '@/lib/automation/agent/layer/agentLayerTransform';
import { arrangeLayers, type LayerArrangeKind } from '@/lib/layer/layerArrange';
import { projectLayerUngroup } from '@/lib/layer/layerUngroup';
import { documentForCropRotation } from '@/tools/cropGeometry';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { createSelectionFromMask, rasterizeRectangle } from '@/model/Selection';
import type { CreativeAssignmentCompilerPortV1, CreativeAssignmentNativeIdsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerSelectionNeutralCompilerV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { applyStraightenPreviewTransformV1, areasInSubjectFrameV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { createCreativePartnerKeptLookMemoryV1, keptLooksAfterV1 } from '@/ui/canvas/agent/partner/creativePartnerKeptLooks';
import { moveTargetOffsets, updateMovedLayerOffsets } from '@/ui/canvas/hooks/gestureGeometry';
import { duplicateEffectNode } from './effectStateHelpers';
import { cloneLayerForest } from './layerStateHelpers';
import { commitLayerSetMap, sizeEachLayer } from './layerSetTransform';
import { planUniformTextScale } from './textUniformScale';
import { useEditorStore, type LayerResourceBridge } from './editorStore';

const SIZE = { width: 16, height: 12 };
const AREA = { x: 3, y: 1, w: 4, h: 2 };
const store = () => useEditorStore.getState();
const marquee = (rect = AREA) => rasterizeRectangle(rect, { ...SIZE, antialias: false });

const look: OpPreset = { id: 'look', label: 'Look', nodes: [{ type: 'exposure', params: { exposure: 0.4 } }] };

beforeEach(() => {
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', ...SIZE });
  store().setDocument(createDocument({ id: 'doc', name: 'Doc', ...SIZE, layers: [photo], activeLayerId: 'photo' }));
  const bins = () => Uint32Array.from({ length: 256 }, (_, index) => (index > 40 && index < 200 ? 4 : 0));
  const histogram: HistogramData = { bins: 256, luminance: bins(), red: bins(), green: bins(), blue: bins(), max: 4, sampleCount: 636 };
  useEditorStore.setState({
    documentByteAdmissionWarning: null,
    resourceBridge: {
      captureHistogram: () => histogram, captureCompositeSample: () => null, copyLayer: vi.fn(), restoreLayer: vi.fn(), flipLayer: vi.fn(), cropLayer: vi.fn(), replaceLayer: vi.fn(), resampleDrawable: vi.fn(),
      disposeBackup: vi.fn(), createLayer: vi.fn(),
    } as unknown as LayerResourceBridge,
  });
});
afterEach(() => { useEditorStore.setState({ resourceBridge: null }); store().setDocument(null); });

/** Every way the app puts an adjustment on a layer, or shows one before it is added. Each returns the document it makes. */
const ADD_PATHS: Record<string, () => Document | null | Promise<Document | null>> = {
  'Adjustments panel and Adjustments menu': () => { store().addEffectToActiveLayer('exposure'); return store().document; },
  'Auto Levels': () => { store().applyAutoLevels(); return store().document; },
  'Auto Color': () => { store().applyAutoColor(); return store().document; },
  'Auto Contrast': () => { store().applyAutoContrast(); return store().document; },
  'Auto White Balance': () => { store().applyAutoWhiteBalance(); return store().document; },
  'a look': () => { store().applyPresetDefinition(look); return store().document; },
  'the preview of a look': () => {
    const document = store().document!;
    const preview = createLookPresetPreview(document, 'photo', look, nextTransientRenderRevision(0))!;
    return documentForLookPresetPreview(document, preview);
  },
  'a menu command after its preview': () => {
    const binding = menuEffectPreviewBinding({ type: 'exposure' }, 'Exposure', () => true, () => null);
    binding.preview.show();
    binding.onSelect();
    return store().document;
  },
  'Repeat last filter': () => {
    const stop = subscribeLastAppliedFilter(() => undefined);
    store().addEffectToActiveLayer('gaussian-blur');
    expect(repeatLastFilter()).toBe(true);
    stop();
    return store().document;
  },
  'a 3D LUT and Match Color': async () => {
    const asset = await createLutAsset('lut', { kind: '3d', size: 2, title: 'Lut', domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24) } as never);
    const made = buildLutEffect(store().document!, 'photo', asset);
    return made.ok ? made.after : null;
  },
  'a saved look in an automation': () => {
    const document = store().document!;
    return buildPortableLookDocumentV1(document, document.layers[0]!, { ...look, schemaVersion: 1, opEngineVersion: 'op-registry-v1' } as never);
  },
  'an Ask look on the photo': () => {
    const source = store().document!;
    const document = { ...source, layers: source.layers.map((layer) => ({ ...layer, effects: [createNewAdjustmentNode('exposure')] })) };
    const compiler = createCreativePartnerSelectionNeutralCompilerV1({
      compile: () => ({ code: 'compiled', document, proofStages: [], affectedLayerIds: ['photo'], affectedEffectIds: [document.layers[0]!.effects[0]!.id] }),
      matchesPreparedGraph: () => true,
    } as unknown as CreativeAssignmentCompilerPortV1);
    const compiled = compiler.compile({ sourceDocument: source, anchorDocument: source } as never);
    return compiled.code === 'compiled' ? compiled.document : null;
  },
  'a recorded step played back': async () => {
    await executeMintedRecipeStep({ type: 'minted-effect-add', op: 'exposure', scope: 'layer', params: { exposure: 0.2, blackLevel: 0 }, opacityBps: 10_000 } as never);
    return store().document;
  },
};

const newNodes = (document: Document | null): AdjustmentNode[] => document?.layers.flatMap((layer) => layer.effects) ?? [];

describe('every way of adding an adjustment', () => {
  it.each(Object.entries(ADD_PATHS))('%s: takes the selection as its area, and nothing selected as the whole layer', async (_name, add) => {
    const empty = store().document!;
    const whole = newNodes(await add());
    expect(whole.length).toBeGreaterThan(0);
    for (const node of whole) expect(node).not.toHaveProperty('area');

    store().setDocument(empty);
    store().setSelectionDirect(marquee());
    const inArea = newNodes(await add());
    expect(inArea).toHaveLength(whole.length);
    for (const node of inArea) expect(resolveAdjustmentArea(node.area!)?.bounds).toEqual(AREA);
    expect(store().document?.selection?.bounds).toEqual(AREA);
  });
});

function shown(document: Document): Record<string, unknown> {
  return Object.fromEntries(document.layers.flatMap((layer) => layer.effects.map((node) => [layer.id, adjustmentAreaSelection(document, layer, node)?.bounds ?? null])));
}

/** A photo with an offset, an adjustment layer and a group, each with an adjustment in the same marquee. */
function picture(photo: Partial<Layer> = {}): Document {
  const layers = [
    { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 10, height: 8, offset: { x: 2, y: 0 } }), ...photo },
    createAdjustmentLayer({ id: 'look', name: 'Look', ...SIZE, effects: [] }),
    createGroupLayer({ id: 'group', name: 'Group', ...SIZE }),
  ];
  let document: Document = { ...createDocument({ id: 'doc', name: 'Doc', ...SIZE, layers, activeLayerId: 'photo' }), selection: marquee() };
  for (const { id } of layers) {
    const added = addAdjustments(document, id, [createNewAdjustmentNode('exposure')]);
    if (!added.ok) throw new Error(added.message);
    document = added.document;
  }
  return { ...document, selection: null };
}

const planned = (operation: DocumentGeometryOperation) => (document: Document) => {
  const plan = planDocumentGeometry(document, operation);
  if (plan.kind !== 'planned') throw new Error(plan.kind);
  return plan.after;
};

type Box = { x: number; y: number; w: number; h: number };
/** Every operation that moves, turns or rewrites a whole picture, and where the marquee's part of the picture ends up. */
const DOCUMENT_OPERATIONS: Record<string, [(document: Document) => Document, Box]> = {
  'Rotate 90 clockwise': [planned({ kind: 'rotate-90-cw' }), { x: 9, y: 3, w: 2, h: 4 }],
  'Rotate 90 counter-clockwise': [planned({ kind: 'rotate-90-ccw' }), { x: 1, y: 9, w: 2, h: 4 }],
  'Rotate 180': [planned({ kind: 'rotate-180' }), { x: 9, y: 9, w: 4, h: 2 }],
  'Flip image horizontal': [planned({ kind: 'flip-horizontal' }), { x: 9, y: 1, w: 4, h: 2 }],
  'Flip image vertical': [planned({ kind: 'flip-vertical' }), { x: 3, y: 9, w: 4, h: 2 }],
  'Crop': [planned({ kind: 'crop', x: 2, y: 1, width: 8, height: 6 }), { x: 1, y: 0, w: 4, h: 2 }],
  'Canvas size': [planned({ kind: 'resize-canvas', width: 20, height: 16, anchor: 'bottom-right' }), { x: 7, y: 5, w: 4, h: 2 }],
  'Image size': [planned({ kind: 'scale-image', width: 32, height: 24 }), { x: 6, y: 2, w: 8, h: 4 }],
  'automation: canvas size': [(document) => buildResizedCanvasDocumentV1(document, 20, 16, 'bottom-right'), { x: 7, y: 5, w: 4, h: 2 }],
};

describe('every operation that rewrites the picture', () => {
  it.each(Object.entries(DOCUMENT_OPERATIONS))('%s: keeps each area on its part of the picture', (_name, [run, expected]) => {
    const before = picture();
    expect(shown(before)).toEqual({ photo: AREA, look: AREA, group: AREA });
    expect(shown(run(before))).toEqual({ photo: expected, look: expected, group: expected });
  });

  it.each([
    ['automation: flip horizontal', 'flip-horizontal' as const, { x: 9, y: 1, w: 4, h: 2 }],
    ['automation: flip vertical', 'flip-vertical' as const, { x: 3, y: 9, w: 4, h: 2 }],
    ['automation: rotate clockwise', 'rotate-90-cw' as const, { x: 9, y: 3, w: 2, h: 4 }],
    ['automation: rotate counter-clockwise', 'rotate-90-ccw' as const, { x: 1, y: 9, w: 2, h: 4 }],
  ])('%s', (_name, operation, expected) => {
    const full = { ...picture(), layers: [picture({ offset: { x: 0, y: 0 }, size: { w: 16, h: 12 }, sourceSize: { w: 16, h: 12 } }).layers[0]!] };
    expect(shown(buildDocumentGeometryDocumentV1(full, operation))).toEqual({ photo: expected });
  });
});

/** Operations on one photo layer. The marquee's part of the layer moves with the layer's own pixels. */
const LAYER_OPERATIONS: Record<string, [(document: Document) => Document, Box]> = {
  'Flip layer horizontal': [() => { store().flipLayer('photo', 'horizontal'); return store().document!; }, { x: 7, y: 1, w: 4, h: 2 }],
  'Flip layer vertical': [() => { store().flipLayer('photo', 'vertical'); return store().document!; }, { x: 3, y: 5, w: 4, h: 2 }],
  'Undo a layer flip': [() => { store().flipLayer('photo', 'horizontal'); store().undo(); return store().document!; }, AREA],
  'Mirror with Free Transform': [(document) => ({ ...document, layers: document.layers.map((layer) => layer.id === 'photo' ? mappedLayer(layer, mirrorMap({ x: 7, y: 4 }, 'horizontal'), 'horizontal')! : layer) }), { x: 7, y: 1, w: 4, h: 2 }],
  'Move': [(document) => ({ ...document, layers: document.layers.map((layer) => layer.id === 'photo' ? mappedLayer(layer, translationMap(2, 3))! : layer) }), { x: 5, y: 4, w: 4, h: 2 }],
  'Extend to a product frame': [(document) => {
    const [photo] = document.layers as [Layer];
    // The 10 by 8 source is drawn at half size, 4 right and 2 down in a 16 by 12 frame.
    const moved = areasInSubjectFrameV1(photo, { scale: 0.5, translateX: 4, translateY: 2 } as never, { width: 10, height: 8 }, SIZE);
    return { ...document, layers: [{ ...moved, offset: { x: 0, y: 0 }, size: { w: 16, h: 12 }, sourceSize: { w: 16, h: 12 } }] };
  }, { x: 4, y: 2, w: 2, h: 1 }],
};

describe('every operation that rewrites one layer', () => {
  it.each(Object.entries(LAYER_OPERATIONS))('%s: keeps the area on the same part of the layer', (_name, [run, expected]) => {
    const before = { ...picture(), layers: [picture().layers[0]!] };
    store().setDocument(before);
    expect(shown(run(before))).toEqual({ photo: expected });
  });

  it('Trim layer to the canvas keeps the area where it was', () => {
    const wide = picture({ size: { w: 24, h: 12 }, sourceSize: { w: 24, h: 12 }, offset: { x: -4, y: 0 } });
    store().setDocument({ ...wide, layers: [wide.layers[0]!] });
    store().cropLayerToBounds('photo');
    expect(store().document!.layers[0]!.size.w).toBe(16);
    expect(shown(store().document!)).toEqual({ photo: AREA });
  });
});

/** A photo filling the canvas and an adjustment layer, in one group or side by side, each adjusted in the same marquee. */
function pictureSet(grouped: boolean): Document {
  const made = picture({ size: { w: 16, h: 12 }, sourceSize: { w: 16, h: 12 }, offset: { x: 0, y: 0 } });
  return { ...made, activeLayerId: grouped ? 'group' : 'photo',
    layers: made.layers.filter(({ id }) => grouped || id !== 'group').map((layer) => ({ ...layer, parentId: grouped && layer.id !== 'group' ? 'group' : null })) };
}
const middle = { x: 8, y: 6 };
const SET_MAPS: Record<string, [() => LayerSetMap, Box, 'horizontal' | 'vertical' | undefined]> = {
  move: [() => translationMap(5, 4), { x: 8, y: 5, w: 4, h: 2 }, undefined],
  size: [() => frameSizeMap([{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 12 }, { x: 0, y: 12 }], 32, 12)!, { x: 6, y: 1, w: 8, h: 2 }, undefined],
  turn: [() => rotationMap(middle, Math.PI), { x: 9, y: 9, w: 4, h: 2 }, undefined],
  'flip horizontal': [() => mirrorMap(middle, 'horizontal'), { x: 9, y: 1, w: 4, h: 2 }, 'horizontal'],
  'flip vertical': [() => mirrorMap(middle, 'vertical'), { x: 3, y: 9, w: 4, h: 2 }, 'vertical'],
};

describe('an adjustment layer transformed together with its photo', () => {
  const cases = Object.entries(SET_MAPS).flatMap(([name, value]) => ([['a group', true], ['several layers', false]] as const).map(([kind, grouped]) => [name, kind, grouped, ...value] as const));
  it.each(cases)('%s of %s: every area stays on the picture, in one Undo step', (_name, _kind, grouped, map, expected, mirror) => {
    const before = pictureSet(grouped);
    store().setDocument(before);
    useEditorStore.setState({ selectedLayerIds: grouped ? ['group'] : ['photo', 'look'] });
    const steps = store().history.undoStack.length;
    expect(commitLayerSetMap('Free transform', map(), mirror)).toBe(true);
    const after = store().document!;
    const ids = before.layers.map(({ id }) => id);
    expect(shown(after)).toEqual(Object.fromEntries(ids.map((id) => [id, expected])));
    expect(store().history.undoStack).toHaveLength(steps + 1);
    store().undo();
    expect(shown(store().document!)).toEqual(Object.fromEntries(ids.map((id) => [id, AREA])));
  });

  it.each([['a group', true], ['several layers', false]] as const)('one height for each of %s: every area stays on the picture', (_kind, grouped) => {
    const before = pictureSet(grouped);
    store().setDocument(before);
    useEditorStore.setState({ selectedLayerIds: grouped ? ['group'] : ['photo', 'look'] });
    expect(sizeEachLayer('h', 24)).toBe(true);
    expect(shown(store().document!)).toEqual(Object.fromEntries(before.layers.map(({ id }) => [id, { x: 6, y: 2, w: 8, h: 4 }])));
  });

  it('previews what it commits when the frame is turned and stretched at once', () => {
    const before = pictureSet(true);
    const target = layerSetTarget(before, 'group')!;
    expect(layerSetFrame(target)).not.toBeNull();
    const { a, b, c, d, e, f } = rotationMap(middle, 0.5);
    const map = { a: a * 1.5, b, c: c * 1.5, d, e, f };
    const moved = mappedLayerSet(target, map)!;
    // The photo becomes a slanted shape here, and each area still lies on the same pixels as the photo's own.
    const landed = shown({ ...before, layers: before.layers.map((layer) => moved.get(layer.id) ?? layer) });
    expect(moved.get('photo')!.quad).toBeDefined();
    for (const id of ['look', 'group']) for (const side of ['x', 'y', 'w', 'h'] as const) expect(Math.abs((landed[id] as Box)[side] - (landed.photo as Box)[side])).toBeLessThanOrEqual(1);
  });

  it('goes along with the Move tool and the arrow keys, but stays on the picture below when moved by itself', () => {
    const before = pictureSet(true);
    const move = (id: string, selected?: string[]) => updateMovedLayerOffsets(before,
      moveTargetOffsets(before, before.layers.find((layer) => layer.id === id)!, undefined, selected), 5, 4);
    const landed = { x: 8, y: 5, w: 4, h: 2 };
    expect(shown(move('group'))).toEqual({ photo: landed, look: landed, group: landed });
    expect(shown(move('photo', ['photo', 'look']))).toEqual({ photo: landed, look: landed, group: AREA });
    expect(shown(move('look'))).toEqual({ photo: AREA, look: AREA, group: AREA });
  });
});

/** Every action that places a photo by itself. Its own area goes with its pixels; the other layers were not part of it. */
const PLACE_ONE: Record<string, () => void> = {
  'typed X': () => store().setLayerPosition('photo', 'x', 5),
  'typed Y': () => store().setLayerPosition('photo', 'y', 4),
  'typed W and H': () => store().setLayerSize('photo', { w: 5, h: 4 }),
  'typed angle': () => store().setLayerRotation('photo', Math.PI),
  'a typed corner': () => store().setLayerCorner('photo', 0, { x: 3, y: 1 }),
  'the Turn menu': () => store().rotateLayerByDegrees('photo', 180),
  'the Align menu': () => store().alignLayer('photo', 'right'),
  'the Align buttons': () => store().commitDocumentChange('Align', store().document!, arrangeLayers(store().document!, ['photo'], 'right', 'canvas')),
  'Snap to a corner': () => store().snapLayerToAnchor('photo', 'bottom-right'),
  Center: () => store().centerLayer('photo'),
  Fit: () => store().fitLayerToBounds('photo'),
  Fill: () => store().fillLayerToBounds('photo'),
  'Reset transform': () => store().resetLayerTransform('photo'),
  'a script or recorded move': () => store().setLayerOffset('photo', { x: 5, y: 3 }),
  ...Object.fromEntries(([['set-position', { x: 5, y: 3 }], ['rotate', { milliDegrees: 180_000 }], ['align', { edge: 'right', target: 'canvas' }],
    ['anchor', { anchor: 'bottom-right', target: 'canvas' }], ['center', { target: 'canvas' }], ['fit', { target: 'canvas' }], ['fill', { target: 'canvas' }]] as const)
    .map(([operation, rest]) => [`an agent's ${operation}`, () => {
      const before = store().document!;
      const after = agentLayerTransformAfterDocumentV1(before, { layerId: 'photo', operation, transform: { layer: 'handle', operation, ...rest } } as never)!;
      store().commitDocumentChange('Agent', before, after);
    }])),
};

/** The photo's place on the canvas, as the map its pixels are drawn through. */
const placeOf = (document: Document) => layerUnitMap(document.layers.find(({ id }) => id === 'photo')!, document.width, document.height);

describe('every action that places one photo', () => {
  it.each(Object.entries(PLACE_ONE))('%s: its area stays on its pixels, and the others stay where they are', (_name, run) => {
    const before = picture();
    store().setDocument(before);
    run();
    const after = store().document!;
    expect(placeOf(after)).not.toEqual(placeOf(before));
    // The area is held in the photo's own pixels, which these actions do not rewrite.
    expect(after.layers[0]!.effects[0]!.area).toEqual(before.layers[0]!.effects[0]!.area);
    expect(shown(after)).toMatchObject({ look: AREA, group: AREA });
  });
});

const ARRANGE: Record<string, [LayerArrangeKind, Box]> = {
  'Align right': ['right', { x: 7, y: 1, w: 4, h: 2 }], 'Align center': ['horizontal-center', { x: 4, y: 1, w: 4, h: 2 }],
  'Align left': ['left', { x: 1, y: 1, w: 4, h: 2 }], 'Align bottom': ['bottom', { x: 3, y: 5, w: 4, h: 2 }], 'Align middle': ['vertical-center', { x: 3, y: 3, w: 4, h: 2 }],
};

describe('Align and Distribute', () => {
  const grouped = (document: Document): Document => ({ ...document, layers: document.layers.map((layer) => ({ ...layer, parentId: layer.id === 'group' ? null : 'group' })) });

  it.each(Object.entries(ARRANGE))('%s takes every area along with the photo', (_name, [kind, expected]) => {
    expect(shown(arrangeLayers(grouped(picture()), ['group'], kind, 'canvas'))).toEqual({ photo: expected, look: expected, group: expected });
    expect(shown(arrangeLayers(picture(), ['photo', 'look'], kind, 'canvas'))).toEqual({ photo: expected, look: expected, group: AREA });
    expect(shown(arrangeLayers(picture(), ['photo'], kind, 'canvas'))).toEqual({ photo: expected, look: AREA, group: AREA });
  });

  it('Distribute moves each area of a layer beside the photos with the photo it lies on', () => {
    const tile = (id: string, x: number) => createRasterLayer({ id, name: id, width: 4, height: 4, offset: { x, y: 0 } });
    let document: Document = createDocument({ id: 'doc', name: 'Doc', width: 24, height: 4, activeLayerId: 'a',
      layers: [tile('a', 0), tile('b', 5), tile('c', 10), createAdjustmentLayer({ id: 'look', name: 'Look', width: 24, height: 4, effects: [] })] });
    for (const x of [1, 6, 11]) {
      const added = addAdjustments({ ...document, selection: rasterizeRectangle({ x, y: 1, w: 2, h: 2 }, { width: 24, height: 4, antialias: false }) }, 'look', [createNewAdjustmentNode('exposure')]);
      if (!added.ok) throw new Error(added.message);
      document = added.document;
    }
    const after = arrangeLayers(document, ['a', 'look', 'c', 'b'], 'distribute-horizontal', 'canvas');
    expect(after.layers.slice(0, 3).map(({ offset }) => offset.x)).toEqual([0, 10, 20]);
    const look = after.layers[3]!;
    expect(look.effects.map((node) => adjustmentAreaSelection(after, look, node)?.bounds)).toEqual([1, 11, 21].map((x) => ({ x, y: 1, w: 2, h: 2 })));
  });
});

describe('straightening', () => {
  const angle = 0.3;
  const maps = (document: Document) => document.layers.map((layer) => [layer.id, composeHomography(layer.effects[0]!.area!.map, invertHomography(layerUnitMap(layer, document.width, document.height))!)] as const);
  /** The same map up to its scale, the canvas having moved by `shift` and grown by `zoom`. */
  const landsAs = (preview: Document, kept: Document, shift: { x: number; y: number }, zoom = 1) => {
    const expected = new Map(maps(kept));
    for (const [id, map] of maps(preview)) for (const point of [{ x: 2, y: 2 }, { x: 11, y: 5 }]) {
      const a = applyHomography(map, point)!, b = applyHomography(expected.get(id)!, { x: (point.x - shift.x) / zoom, y: (point.y - shift.y) / zoom })!;
      expect([a.x, a.y]).toEqual([expect.closeTo(b.x, 6), expect.closeTo(b.y, 6)]);
    }
  };

  it('previews every area where the kept crop puts it', () => {
    const before = picture();
    const crop = { x: 2, y: 2, width: 12, height: 8 };
    landsAs(documentForCropRotation(before, angle), planned({ kind: 'crop', ...crop, angle })(before), crop);
  });

  it('an Ask draft shows every area where its zoomed photo is', () => {
    const preview = applyStraightenPreviewTransformV1(picture(), { angleMillidegrees: 10_000 } as never, false);
    const [photo, ...others] = maps(preview);
    for (const [, map] of others) for (const point of [{ x: 4, y: 2 }, { x: 11, y: 7 }]) {
      const a = applyHomography(map, point)!, b = applyHomography(photo![1], point)!;
      expect([a.x, a.y]).toEqual([expect.closeTo(b.x, 6), expect.closeTo(b.y, 6)]);
    }
  });
});

describe('changing the order of layers', () => {
  it.each<[string, (document: Document) => Document]>([
    ['reorder', (document) => ({ ...document, layers: [...document.layers].reverse() })],
    ['ungroup', (document) => projectLayerUngroup(document, 'group')],
  ])('%s leaves every area where it is', (_name, run) => {
    const before = pictureSet(true);
    const after = shown(run(before));
    for (const box of Object.values(after)) expect(box).toEqual(AREA);
    expect(after).toMatchObject({ photo: AREA, look: AREA });
  });
});

describe('text', () => {
  const words = { content: 'Hi', x: 4, y: 4, fontSize: 12, fontFamily: 'Arial', color: '#000000', align: 'left', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.2, boxWidth: 8 } as TextContent;

  it('growing the box of a line of text leaves the area where it was', () => {
    const [shownLayer] = picture({ text: { ...words, boxWidth: undefined } }).layers as [Layer];
    // Only words with every adjustment switched off grow their box.
    const layer = { ...shownLayer, effects: shownLayer.effects.map((node) => ({ ...node, enabled: false })) };
    const plan = planPointTextSourceV1(layer, layer.text!, { left: -2, top: -1, right: 13, bottom: 9 }, false);
    if (plan.kind !== 'resize') throw new Error(plan.kind);
    expect(plan.layer.size).toEqual({ w: 15, h: 10 });
    expect(shown({ ...picture(), layers: [plan.layer] })).toEqual({ photo: AREA });
  });

  it('scaling the type scales the area with it', () => {
    const document = picture({ text: words, offset: { x: 0, y: 0 } });
    const [layer] = document.layers as [Layer];
    const plan = planUniformTextScale(layer, document.layers, 2, { x: 0, y: 0 }, false)!;
    expect(shown({ ...document, width: 32, height: 24, layers: [{ ...layer, ...plan }] })).toEqual({ photo: { x: 6, y: 2, w: 8, h: 4 } });
  });
});

describe('copies', () => {
  it('a duplicated adjustment and a duplicated layer keep the area', () => {
    const before = picture();
    const twin = duplicateEffectNode(before, 'photo', before.layers[0]!.effects[0]!.id)!;
    expect(adjustmentAreaSelection(twin.document, twin.document.layers[0]!, twin.node)?.bounds).toEqual(AREA);
    const { clones } = cloneLayerForest(before, ['photo']);
    expect(adjustmentAreaSelection(before, clones[0]!, clones[0]!.effects[0]!)?.bounds).toEqual(AREA);
    expect(layerUnitMap(clones[0]!, 16, 12)).toEqual(layerUnitMap(before.layers[0]!, 16, 12));
  });
});

it('a look Ask kept inside a selection is not rewritten by a later request about the whole photo', () => {
  const layer = createRasterLayer({ name: 'Photo', width: 4, height: 4 });
  const plain = createDocument({ name: 'Shelf', width: 4, height: 4, layers: [layer] });
  const look = { ...createAdjustmentNode('exposure'), id: 'cp-global-0000000000000000-a' };
  const kept = (selected: boolean) => {
    const selection = selected ? createSelectionFromMask(4, 4, new Float32Array(16).fill(0.5), 0) : null;
    const added = addAdjustments({ ...plain, selection }, layer.id, [look]);
    if (!added.ok) throw new Error(added.message);
    const operation = { kind: 'exposure', exposureMilliEv: 500, instanceId: 'one', scope: { kind: 'whole-photo' } };
    const memory = createCreativePartnerKeptLookMemoryV1(() => null);
    memory.rebase(plain, added.document, (prior) => keptLooksAfterV1({
      prior, masks: [], source: plain, automatic: () => false,
      graph: { operations: [operation], regions: [] } as unknown as CreativeAssignmentGraphV1,
      ids: { globalEffects: [{ instanceId: 'one', effectId: look.id }], regionAdjustments: [] } as unknown as CreativeAssignmentNativeIdsV1,
    }));
    return memory.looksIn(added.document).length;
  };
  expect([kept(false), kept(true)]).toEqual([1, 0]);
});
