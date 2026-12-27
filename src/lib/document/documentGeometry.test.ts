import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent, createLayerStyle, type LayerQuad, type LayerStyle, type LayerStyleType } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { materializeSelectionGeometry } from '@/lib/selection/selectionGeometry';
import { sourceToDocumentPoint, layerDocumentCorners } from '@/lib/layer/layerTransform';

import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryOperation } from './documentGeometry';
import { buildResizedCanvasDocumentV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent } from '@/model/VectorContent';

function documentWithLayer() {
  const layer = createRasterLayer({ id: 'raster', name: 'Raster', width: 100, height: 50 });
  layer.sourceSize = { w: 10, h: 20 };
  layer.size = { w: 100, h: 50 };
  layer.hasMask = true;
  return createDocument({ id: 'doc', name: 'Geometry', width: 100, height: 50, layers: [layer], guides: [{ id: 'vertical', orientation: 'vertical', position: 25 }], annotations: [{ id: 'inside', x: 20, y: 10, text: 'Keep', createdAt: 1 }, { id: 'outside', x: 95, y: 45, text: 'Drop', createdAt: 2 }], layoutFrames: [{ id: 'frame', name: 'Frame', x: 10, y: 5, width: 40, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }] });
}

describe('document geometry planning', () => {
  it('keeps a true identity as an identity', () => {
    const document = documentWithLayer();
    expect(planDocumentGeometry(document, { kind: 'resize-canvas', width: 100, height: 50, anchor: 'center' })).toEqual({ kind: 'no-op' });
  });

  it('detaches the operation before an async host can mutate its caller-owned object', () => {
    const document = documentWithLayer();
    const operation = { kind: 'crop' as const, x: 2, y: 1, width: 80, height: 40 };
    const result = planDocumentGeometry(document, operation);
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    operation.x = 10;
    operation.width = 20;
    expect(result.operation).toEqual({ kind: 'crop', x: 2, y: 1, width: 80, height: 40 });
    expect(Object.isFrozen(result.operation)).toBe(true);
    expect(result.after).toMatchObject({ width: 80, height: 40 });
  });

  it('gives a cropped adjustment or group its own size objects', () => {
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 100, height: 50, effects: [] });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50 });
    const result = planDocumentGeometry({ ...documentWithLayer(), layers: [adjustment, group] }, { kind: 'crop', x: 2, y: 1, width: 80, height: 40 });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    const sizes = result.after.layers.flatMap(layer => [layer.size, layer.sourceSize]);
    expect(sizes).toEqual(Array(4).fill({ w: 80, h: 40 }));
    expect(new Set(sizes).size).toBe(4);
  });

  it('plans the crop and requested square size as one edit and retains the original raster', () => {
    const document = documentWithLayer();
    const operation = { kind: 'crop' as const, x: 20, y: 0, width: 40, height: 40, outputSquarePixels: 80 };
    const result = planDocumentGeometry(document, operation);
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.outputSize).toEqual({ w: 80, h: 80 });
    expect(result.after.layers[0]).toMatchObject({ sourceSize: { w: 10, h: 20 }, size: { w: 200, h: 100 }, offset: { x: -40, y: 0 } });
    expect(result.after.guides[0]?.position).toBe(10);
    expect(result.after.annotations).toEqual([{ id: 'inside', x: 0, y: 20, text: 'Keep', createdAt: 1 }]);
    expect(result.resourceEntries[0]).toMatchObject({ source: null, mask: null });
    expect(planDocumentGeometry(document, { ...operation, height: 30 })).toEqual({ kind: 'refused', reason: 'invalid-operation' });
  });

  it('plans canvas resize metadata and a document-grid mask without allocating selection output', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'center' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.revision).toBe(document.revision);
    expect(result.after.layers[0]?.offset).toEqual({ x: 10, y: 10 });
    expect(result.after.guides).toEqual([{ id: 'vertical', orientation: 'vertical', position: 35 }]);
    expect(result.after.layoutFrames[0]).toMatchObject({ x: 20, y: 15, width: 40, height: 20 });
    expect(result.selectionPlan).toBeNull();
    expect(result.resourceEntries[0]).toMatchObject({ source: null, mask: null });
  });

  it('scales physical raster bytes from source dimensions rather than display literals', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'scale-image', width: 200, height: 25, sampling: 'nearest' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]).toMatchObject({ sourceSize: { w: 20, h: 10 }, size: { w: 200, h: 25 } });
    expect(result.resourceEntries[0]).toMatchObject({ source: { from: { w: 10, h: 20 }, to: { w: 20, h: 10 } }, mask: { from: { w: 10, h: 20 }, to: { w: 20, h: 10 }, documentGrid: false } });
  });

  it('refuses an extreme scale before publishing an unsafe physical source dimension', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const before = {
      ...document,
      width: 1,
      height: 1,
      layers: [{ ...layer, sourceSize: { w: Number.MAX_SAFE_INTEGER, h: 1 }, size: { w: 1, h: 1 } }],
      selection: null,
    };
    expect(planDocumentGeometry(before, { kind: 'scale-image', width: 2, height: 1 })).toEqual({ kind: 'refused', reason: 'invalid-document' });
  });

  it('scales every pixel-valued layout-frame field with anisotropic image scale', () => {
    const document = documentWithLayer();
    const frame = document.layoutFrames[0];
    if (!frame) throw new Error('Missing frame.');
    const before = { ...document, layoutFrames: [{ ...frame, columns: 2, gutter: 3, safeArea: { top: 2, right: 3, bottom: 4, left: 5 } }] };
    const result = planDocumentGeometry(before, { kind: 'scale-image', width: 200, height: 150 });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layoutFrames[0]).toMatchObject({
      x: 20, y: 15, width: 80, height: 60, gutter: 6,
      margin: { top: 3, right: 4, bottom: 9, left: 8 },
      safeArea: { top: 6, right: 6, bottom: 12, left: 10 },
    });
  });

  it('plans the non-raster mask carrier with its document-grid mask when dimensions change', () => {
    const document = documentWithLayer();
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50 });
    group.hasMask = true;
    const before = { ...document, layers: [group] };
    const resized = planDocumentGeometry(before, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'top-left' });
    const flipped = planDocumentGeometry(before, { kind: 'flip-horizontal' });
    if (resized.kind !== 'planned' || flipped.kind !== 'planned') throw new Error('Expected geometry plans.');
    expect(resized.resourceEntries[0]).toEqual({
      layerId: 'group', operation: 'resize-canvas',
      source: { from: { w: 100, h: 50 }, to: { w: 120, h: 70 } },
      mask: { from: { w: 100, h: 50 }, to: { w: 120, h: 70 }, documentGrid: true },
    });
    expect(flipped.resourceEntries[0]).toMatchObject({ source: null, mask: { documentGrid: true } });
  });

  it('does not plan ResourceManager work for unmasked non-raster layers', () => {
    const document = documentWithLayer();
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50 });
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 100, height: 50, effects: [] });
    const result = planDocumentGeometry({ ...document, layers: [group, adjustment] }, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'top-left' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.resourceEntries).toEqual([
      { layerId: 'group', operation: 'none', source: null, mask: null },
      { layerId: 'adjustment', operation: 'none', source: null, mask: null },
    ]);
  });

  it('keeps an unquadded physical raster flip affine while reorienting its bytes', () => {
    const document = documentWithLayer();
    const result = planDocumentGeometry(document, { kind: 'flip-horizontal' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]?.quad).toBeUndefined();
    expect(result.after.layers[0]).toMatchObject({ offset: { x: 0, y: 0 }, rotation: 0 });
    expect(result.resourceEntries[0]).toMatchObject({ source: { from: { w: 10, h: 20 }, to: { w: 10, h: 20 } } });
  });

  it('maps rotated source-size/display-size raster flip corners through the physical source reflection without introducing a quad', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const before = { ...document, layers: [{ ...layer, offset: { x: 11, y: 7 }, rotation: Math.PI / 6 }] };
    const sourceCorners = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 0, y: 20 }];
    for (const [operation, mapSource, mapDocument] of [
      ['flip-horizontal', (point: { x: number; y: number }) => ({ x: 10 - point.x, y: point.y }), (point: { x: number; y: number }) => ({ x: 100 - point.x, y: point.y })],
      ['flip-vertical', (point: { x: number; y: number }) => ({ x: point.x, y: 20 - point.y }), (point: { x: number; y: number }) => ({ x: point.x, y: 50 - point.y })],
    ] as const) {
      const result = planDocumentGeometry(before, { kind: operation });
      if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
      const after = result.after.layers[0];
      if (!after) throw new Error('Missing planned layer.');
      expect(after.quad).toBeUndefined();
      for (const corner of sourceCorners) {
        const original = sourceToDocumentPoint(before.layers[0]!, corner);
        const actual = sourceToDocumentPoint(after, mapSource(corner));
        const expected = mapDocument(original);
        expect(actual.x).toBeCloseTo(expected.x, 10);
        expect(actual.y).toBeCloseTo(expected.y, 10);
      }
    }
  });

  it('maps every rotated physical-raster source corner through scale and quarter-turn without conflating source and display sizes', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const before = { ...document, layers: [{ ...layer, offset: { x: 11, y: 7 }, rotation: Math.PI / 6 }] };
    const corners = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 0, y: 20 }];
    const scaled = planDocumentGeometry(before, { kind: 'scale-image', width: 200, height: 25 });
    const turned = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
    if (scaled.kind !== 'planned' || turned.kind !== 'planned') throw new Error('Expected geometry plans.');
    const scaledLayer = scaled.after.layers[0];
    const turnedLayer = turned.after.layers[0];
    if (!scaledLayer || !turnedLayer) throw new Error('Missing planned layer.');
    for (const corner of corners) {
      const original = sourceToDocumentPoint(before.layers[0]!, corner);
      const actual = sourceToDocumentPoint(scaledLayer, { x: corner.x * 2, y: corner.y * 0.5 });
      expect(actual.x).toBeCloseTo(original.x * 2, 10);
      expect(actual.y).toBeCloseTo(original.y * 0.5, 10);
    }
    // Physical CW bytes map an old source point (x,y) to (20-y,x).
    for (const corner of corners) {
      const original = sourceToDocumentPoint(before.layers[0]!, corner);
      const actual = sourceToDocumentPoint(turnedLayer, { x: 20 - corner.y, y: corner.x });
      expect(actual.x).toBeCloseTo(50 - original.y, 10);
      expect(actual.y).toBeCloseTo(original.x, 10);
    }
  });

  it('uses a quad for a reflected editable text layer while retaining its sidecar, source, and mask', () => {
    const document = documentWithLayer();
    const source = document.layers[0];
    if (!source) throw new Error('Missing layer.');
    const text = createTextContent(100, 50);
    const textLayer = { ...source, text, rotation: Math.PI / 6 };
    const before = { ...document, layers: [textLayer] };
    const result = planDocumentGeometry(before, { kind: 'flip-horizontal' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    const after = result.after.layers[0];
    expect(after).toMatchObject({ sourceSize: { w: 10, h: 20 }, size: { w: 100, h: 50 }, text });
    expect(after?.quad).toBeDefined();
    expect(result.resourceEntries[0]).toMatchObject({ source: null, mask: null });
  });

  it('maps a rotated editable layer from its original center before uniform scaling', () => {
    const document = documentWithLayer();
    const source = document.layers[0];
    if (!source) throw new Error('Missing layer.');
    const before = { ...document, layers: [{ ...source, text: createTextContent(100, 50), offset: { x: 11, y: 7 }, rotation: Math.PI / 6 }] };
    const result = planDocumentGeometry(before, { kind: 'scale-image', width: 200, height: 100 });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]).toMatchObject({ sourceSize: { w: 10, h: 20 }, size: { w: 200, h: 100 }, offset: { x: 22, y: 14 }, rotation: Math.PI / 6 });
  });

  it('maps and permutes an existing quad for a physical quarter-turn', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const before = { ...document, layers: [{ ...layer, quad: { corners: [{ x: 10, y: 0 }, { x: 100, y: 0 }, { x: 90, y: 50 }, { x: 0, y: 50 }] as const } }] };
    const result = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.after.layers[0]?.quad?.corners).toEqual([
      { x: 0, y: 0 }, { x: 50, y: 10 }, { x: 50, y: 100 }, { x: 0, y: 90 },
    ]);
  });

  it('refuses malformed quads before planning any partial after-state', () => {
    const document = documentWithLayer();
    const layer = document.layers[0];
    if (!layer) throw new Error('Missing layer.');
    const malformed = { ...document, layers: [{ ...layer, quad: { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }] as const } }] };
    expect(planDocumentGeometry(malformed, { kind: 'rotate-90-cw' })).toEqual({ kind: 'refused', reason: 'invalid-quad' });
  });

  it('refuses unsupported non-raster quads and malformed document selections', () => {
    const document = documentWithLayer();
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50 });
    const nonRasterQuad = { ...document, layers: [{ ...group, quad: { corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] as const } }] };
    expect(planDocumentGeometry(nonRasterQuad, { kind: 'flip-horizontal' })).toEqual({ kind: 'refused', reason: 'invalid-quad' });
    const selection = createSelectionFromMask(100, 50, new Float32Array(5000));
    expect(planDocumentGeometry({ ...document, selection: { ...selection, width: 99 } }, { kind: 'flip-horizontal' })).toEqual({ kind: 'refused', reason: 'invalid-document' });
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -0.1, 2]) {
      const data = new Float32Array(5000);
      data[17] = bad;
      const badDoc = { ...document, selection: { ...selection, data } };
      expect(planDocumentGeometry(badDoc, { kind: 'flip-horizontal' })).toEqual({ kind: 'refused', reason: 'invalid-document' });
      // Non-finite fails validDocument before identity check; finite out-of-range passes validDocument and fails in selection planning.
      const onIdentity = planDocumentGeometry(badDoc, { kind: 'resize-canvas', width: 100, height: 50, anchor: 'center' });
      expect(onIdentity).toEqual(Number.isFinite(bad) ? { kind: 'no-op' } : { kind: 'refused', reason: 'invalid-document' });
    }
  });

  it('refuses unknown operation kinds at the runtime boundary', () => {
    expect(planDocumentGeometry(documentWithLayer(), { kind: 'not-a-real-operation' } as never)).toEqual({ kind: 'refused', reason: 'invalid-operation' });
  });

  it('predicts the same retained bytes whether the selection owns its buffer or views a larger one', () => {
    const document = documentWithLayer();
    const owned = createSelectionFromMask(100, 50, new Float32Array(5000).fill(1));
    const view = { ...owned, data: new Float32Array(new ArrayBuffer(5000 * 4 * 64), 0, 5000) };
    view.data.set(owned.data);
    const fromOwned = planDocumentGeometry({ ...document, selection: owned }, { kind: 'flip-horizontal' });
    const fromView = planDocumentGeometry({ ...document, selection: view }, { kind: 'flip-horizontal' });
    if (fromOwned.kind !== 'planned') throw new Error('Expected a geometry plan.');
    // The flip writes a fresh selection, so the source's backing size cannot change what the after-document retains.
    expect(fromView).toMatchObject({ kind: 'planned', predictedRetainedBytes: fromOwned.predictedRetainedBytes });
  });

  it('binds materialization to the exact document identity, id, and revision without bumping it', () => {
    const document = documentWithLayer();
    const selection = createSelectionFromMask(100, 50, new Float32Array(5000).fill(1));
    const before = { ...document, selection };
    const result = planDocumentGeometry(before, { kind: 'crop', x: 10, y: 5, width: 80, height: 40 });
    if (result.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(result.selectionPlan?.outputBytes).toBe(80 * 40 * Float32Array.BYTES_PER_ELEMENT);
    if (!result.selectionPlan) throw new Error('Expected selection plan.');
    const materialized = materializeDocumentGeometryPlan(result, before);
    expect(materialized).toMatchObject({ width: 80, height: 40, revision: before.revision });
    expect(materialized?.selection?.data[0]).toBe(1);
    expect(materializeDocumentGeometryPlan(result, { ...before })).toBeNull();
    expect(materializeDocumentGeometryPlan(result, { ...before, revision: before.revision + 1 })).toBeNull();
  });

  it('crops selection data by the source crop origin and drops only cropped annotations', () => {
    const document = documentWithLayer();
    const data = new Float32Array(5000);
    data[102] = 0.75;
    const selection = createSelectionFromMask(100, 50, data);
    const before = { ...document, selection };
    const result = planDocumentGeometry(before, { kind: 'crop', x: 2, y: 1, width: 80, height: 40 });
    if (result.kind !== 'planned' || !result.selectionPlan) throw new Error('Expected selection plan.');
    const afterSelection = materializeSelectionGeometry(result.selectionPlan);
    expect(afterSelection.data[0]).toBe(selection.data[102]);
    expect(result.after.annotations).toEqual([{ id: 'inside', x: 18, y: 9, text: 'Keep', createdAt: 1 }]);
  });

  it('maps annotations through scale, flip, and quarter-turn without changing their records', () => {
    const document = documentWithLayer();
    const scaled = planDocumentGeometry(document, { kind: 'scale-image', width: 200, height: 100 });
    const flipped = planDocumentGeometry(document, { kind: 'flip-horizontal' });
    const turned = planDocumentGeometry(document, { kind: 'rotate-90-cw' });
    if (scaled.kind !== 'planned' || flipped.kind !== 'planned' || turned.kind !== 'planned') throw new Error('Expected geometry plans.');
    expect(scaled.after.annotations[0]).toEqual({ id: 'inside', x: 40, y: 20, text: 'Keep', createdAt: 1 });
    expect(flipped.after.annotations[0]).toEqual({ id: 'inside', x: 80, y: 10, text: 'Keep', createdAt: 1 });
    expect(turned.after.annotations[0]).toEqual({ id: 'inside', x: 40, y: 20, text: 'Keep', createdAt: 1 });
  });
});

it('plans a half turn with unchanged source sizes and reflected document metadata', () => {
  const document = documentWithLayer();
  const plan = planDocumentGeometry(document, { kind: 'rotate-180' });
  if (plan.kind !== 'planned') throw new Error('Expected plan.');
  expect(plan.outputSize).toEqual({ w: 100, h: 50 });
  expect(plan.after.layers[0]?.sourceSize).toEqual({ w: 10, h: 20 });
  expect(plan.after.layers[0]?.size).toEqual({ w: 100, h: 50 });
  expect(plan.after.guides).toEqual([{ id: 'vertical', orientation: 'vertical', position: 75 }]);
  expect(plan.after.annotations[0]).toMatchObject({ x: 80, y: 40 });
  expect(plan.resourceEntries[0]).toMatchObject({ operation: 'rotate-180', source: { from: { w: 10, h: 20 }, to: { w: 10, h: 20 } } });
});

describe('document geometry carries mask placement with the image', () => {
  it.each([
    ['rotate-90-cw', { x: 3, y: 7 }],
    ['rotate-90-ccw', { x: -3, y: -7 }],
    ['rotate-180', { x: -7, y: 3 }],
    ['flip-horizontal', { x: -7, y: -3 }],
    ['flip-vertical', { x: 7, y: 3 }],
  ] as const)('maps displaced masks through %s independently of link and enable state', (kind, offset) => {
    const document = documentWithLayer();
    const raster = document.layers[0]!;
    const text = {
      ...createRasterLayer({ id: 'text', name: 'Text', width: 10, height: 20 }),
      text: createTextContent(10, 20),
    };
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50, hasMask: true });
    const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 100, height: 50, effects: [] });
    const properties = { offset: { x: 7, y: -3 }, feather: 2, density: 0.5, inverted: true };
    const zeroProperties = { offset: { x: 0, y: 0 } };
    const before = { ...document, layers: [
      { ...raster, maskProperties: properties, maskLinked: false },
      { ...text, hasMask: true, maskProperties: properties, maskEnabled: false },
      { ...group, maskProperties: properties },
      { ...adjustment, hasMask: true, maskProperties: properties },
      { ...raster, id: 'unmasked', hasMask: false },
      { ...raster, id: 'zero-offset', maskProperties: zeroProperties },
    ] };

    const plan = planDocumentGeometry(before, { kind });
    if (plan.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(plan.after.layers.map(layer => layer.maskProperties)).toEqual([
      ...Array.from({ length: 4 }, () => ({ ...properties, offset })),
      undefined,
      zeroProperties,
    ]);
    expect(plan.after.layers[0]?.maskLinked).toBe(false);
    expect(plan.after.layers[1]?.maskEnabled).toBe(false);
    expect(plan.after.layers[5]?.maskProperties).toBe(zeroProperties);
    expect(properties.offset).toEqual({ x: 7, y: -3 });
    expect(plan.resourceEntries.map(entry => entry.mask?.documentGrid)).toEqual([
      false, undefined, true, true, undefined, false,
    ]);
  });

  it.each<{ operation: DocumentGeometryOperation; offset: { x: number; y: number } }>([
    { operation: { kind: 'scale-image', width: 200, height: 25 }, offset: { x: 14, y: -1.5 } },
    { operation: { kind: 'crop', x: 10, y: 5, width: 30, height: 30, angle: Math.PI / 4, outputSquarePixels: 60 },
      offset: { x: 10 * Math.SQRT2, y: 4 * Math.SQRT2 } },
    { operation: { kind: 'resize-canvas', width: 120, height: 70, anchor: 'center' }, offset: { x: 7, y: -3 } },
    { operation: { kind: 'crop', x: 10, y: 5, width: 30, height: 20 }, offset: { x: 7, y: -3 } },
  ])('applies only the linear part of $operation.kind to a raster mask displacement', ({ operation, offset }) => {
    const document = documentWithLayer();
    const raster = document.layers[0]!;
    const before = { ...document, layers: [{ ...raster, maskProperties: { offset: { x: 7, y: -3 } } }] };
    const plan = planDocumentGeometry(before, operation);
    if (plan.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(plan.after.layers[0]?.maskProperties?.offset?.x).toBeCloseTo(offset.x, 12);
    expect(plan.after.layers[0]?.maskProperties?.offset?.y).toBeCloseTo(offset.y, 12);
  });

  it('maps both pieces of placement for a group mask moved before unlinking', () => {
    const document = documentWithLayer();
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 50, hasMask: true, rotation: 0.25 });
    const before = { ...document, layers: [{
      ...group, offset: { x: 5, y: 2 }, maskLinked: false, maskProperties: { offset: { x: 7, y: -3 } },
    }] };
    const plan = planDocumentGeometry(before, { kind: 'flip-horizontal' });
    if (plan.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(plan.after.layers[0]).toMatchObject({
      offset: { x: -5, y: 2 }, rotation: -0.25, maskProperties: { offset: { x: -7, y: -3 } },
    });
    const scaled = planDocumentGeometry(before, { kind: 'scale-image', width: 200, height: 100 });
    if (scaled.kind !== 'planned') throw new Error('Expected a geometry plan.');
    expect(scaled.after.layers[0]).toMatchObject({
      offset: { x: 10, y: 4 }, rotation: 0.25, maskProperties: { offset: { x: 14, y: -6 } },
    });
  });
});

describe('invertible document geometry on odd sizes and non-square offset layers', () => {
  it.each([
    ['flip-horizontal', 'flip-horizontal'],
    ['flip-vertical', 'flip-vertical'],
    ['rotate-90-cw', 'rotate-90-ccw'],
    ['rotate-90-ccw', 'rotate-90-cw'],
    ['rotate-180', 'rotate-180'],
  ] as const)('inverts %s via %s on odd canvases with non-square offset layers and selections', (forward, inverse) => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 15, height: 9 });
    const badge = createRasterLayer({ id: 'badge', name: 'Badge', width: 7, height: 5 });
    badge.sourceSize = { w: 11, h: 3 };
    badge.size = { w: 7, h: 5 };
    badge.offset = { x: 3, y: 2 };
    badge.hasMask = true;
    const floating = createRasterLayer({ id: 'floating', name: 'Floating', width: 5, height: 9 });
    floating.offset = { x: -2, y: 4 };
    floating.rotation = 0.25;
    const mask = new Float32Array(15 * 9);
    for (let i = 0; i < mask.length; i += 1) mask[i] = (i % 17) / 16;
    const selection = createSelectionFromMask(15, 9, mask);
    const before = {
      ...createDocument({
        id: 'odd-inverse',
        name: 'Odd Inverse',
        width: 15,
        height: 9,
        layers: [base, badge, floating],
        guides: [{ id: 'g-v', orientation: 'vertical', position: 4 }, { id: 'g-h', orientation: 'horizontal', position: 3 }],
        annotations: [{ id: 'a1', x: 6, y: 2, text: 'Pin', createdAt: 1 }],
      }),
      selection,
    };

    const step1 = planDocumentGeometry(before, { kind: forward });
    if (step1.kind !== 'planned') throw new Error(`Expected forward plan for ${forward}.`);
    const mid = materializeDocumentGeometryPlan(step1, before);
    if (!mid) throw new Error('Expected materialized intermediate document.');

    const step2 = planDocumentGeometry(mid, { kind: inverse });
    if (step2.kind !== 'planned') throw new Error(`Expected inverse plan for ${inverse}.`);
    const roundTripped = materializeDocumentGeometryPlan(step2, mid);
    if (!roundTripped) throw new Error('Expected materialized round-trip document.');

    expect(roundTripped.width).toBe(before.width);
    expect(roundTripped.height).toBe(before.height);
    expect(roundTripped.guides).toEqual(before.guides);
    expect(roundTripped.annotations).toEqual(before.annotations);
    expect(Array.from(roundTripped.selection?.data ?? [])).toEqual(Array.from(selection.data));
    for (let index = 0; index < before.layers.length; index += 1) {
      const expected = before.layers[index]!;
      const actual = roundTripped.layers[index]!;
      expect(actual.sourceSize).toEqual(expected.sourceSize);
      expect(actual.size).toEqual(expected.size);
      expect(actual.offset.x).toBeCloseTo(expected.offset.x, 12);
      expect(actual.offset.y).toBeCloseTo(expected.offset.y, 12);
      expect(Object.is(actual.rotation, expected.rotation)).toBe(true);
      expect(actual.quad).toEqual(expected.quad);
    }
  });
});

describe('documentGeometry.behavior', () => {
  const ODD_DOCUMENT_NAME = 'Hero <img src=x> "2026" \\ (draft) [1+2]*? 🎨 العربية';
  const ODD_LAYER_NAMES = [
    'Layer (1) $100 [a-z]+',
    '  leading & trailing  ',
    'Emoji 🖼️ / slash \\ backslash',
    'Group "quoted" & <tag>',
    'Look — 100% ^caret$',
  ] as const;

  function selectionWithPixel(width: number, height: number, x: number, y: number, value = 1) {
    const data = new Float32Array(width * height);
    data[y * width + x] = value;
    return createSelectionFromMask(width, height, data);
  }

  describe('document geometry edge cases: empty, 1x1, odd names, zero/huge sizes, and sequential runs', () => {
    it('plans and materializes all geometry operations on a document with zero layers', () => {
      const empty = createDocument({
        id: 'empty-doc',
        name: ODD_DOCUMENT_NAME,
        width: 20,
        height: 10,
        layers: [],
        guides: [{ id: 'g1', orientation: 'vertical', position: 6 }],
        annotations: [{ id: 'a1', x: 5, y: 4, text: 'Note <1>', createdAt: 1 }],
      });

      const ops: readonly DocumentGeometryOperation[] = [
        { kind: 'resize-canvas', width: 30, height: 16, anchor: 'bottom-right' },
        { kind: 'crop', x: 2, y: 1, width: 12, height: 6 },
        { kind: 'scale-image', width: 40, height: 20 },
        { kind: 'flip-horizontal' },
        { kind: 'flip-vertical' },
        { kind: 'rotate-90-cw' },
        { kind: 'rotate-90-ccw' },
        { kind: 'rotate-180' },
      ];

      for (const op of ops) {
        const planned = planDocumentGeometry(empty, op);
        expect(planned.kind).toBe('planned');
        if (planned.kind !== 'planned') continue;
        const after = materializeDocumentGeometryPlan(planned, empty);
        expect(after).not.toBeNull();
        expect(after?.layers).toEqual([]);
        expect(after?.name).toBe(ODD_DOCUMENT_NAME);
        expect(planned.resourceEntries).toEqual([]);
      }
    });

    it('handles 1x1 documents across resize-canvas, scale-image, rotate, flip, and selection preservation', () => {
      const layer = createRasterLayer({ id: 'px', name: ODD_LAYER_NAMES[0], width: 1, height: 1, hasMask: true });
      const oneByOne = {
        ...createDocument({ id: 'one', name: ODD_DOCUMENT_NAME, width: 1, height: 1, layers: [layer] }),
        selection: selectionWithPixel(1, 1, 0, 0, 0.75),
      };

      // 1x1 crop to full frame is a no-op.
      expect(planDocumentGeometry(oneByOne, { kind: 'crop', x: 0, y: 0, width: 1, height: 1 })).toEqual({ kind: 'no-op' });

      // Expanding 1x1 to 5x3 from bottom-right puts the single pixel and selection at (4, 2).
      const expanded = planDocumentGeometry(oneByOne, { kind: 'resize-canvas', width: 5, height: 3, anchor: 'bottom-right' });
      expect(expanded.kind).toBe('planned');
      if (expanded.kind !== 'planned') return;
      const afterExpand = materializeDocumentGeometryPlan(expanded, oneByOne);
      expect(afterExpand?.width).toBe(5);
      expect(afterExpand?.height).toBe(3);
      expect(afterExpand?.layers[0]?.offset).toEqual({ x: 4, y: 2 });
      expect(afterExpand?.selection?.data[2 * 5 + 4]).toBe(0.75);
      expect(afterExpand?.selection?.bounds).toEqual({ x: 4, y: 2, w: 1, h: 1 });

      // 1x1 flip/rotate still produce a planned edit with unchanged 1x1 selection reference (unchanged shape).
      for (const kind of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw', 'rotate-180'] as const) {
        const result = planDocumentGeometry(oneByOne, { kind });
        expect(result.kind).toBe('planned');
        if (result.kind !== 'planned') continue;
        expect(result.selectionPlan).toBeNull();
        const materialized = materializeDocumentGeometryPlan(result, oneByOne);
        expect(materialized?.selection).toBe(oneByOne.selection);
      }
    });

    it('refuses zero, negative, non-integer, NaN, and out-of-bounds crop/scale/resize dimensions', () => {
      const layer = createRasterLayer({ id: 'base', name: 'Base', width: 40, height: 30 });
      const doc = createDocument({ id: 'bounds', name: 'Bounds', width: 40, height: 30, layers: [layer] });

      const invalidOps: readonly DocumentGeometryOperation[] = [
        { kind: 'resize-canvas', width: 0, height: 30, anchor: 'center' },
        { kind: 'resize-canvas', width: -10, height: 30, anchor: 'center' },
        { kind: 'resize-canvas', width: 40.5, height: 30, anchor: 'center' },
        { kind: 'resize-canvas', width: Number.NaN, height: 30, anchor: 'center' },
        { kind: 'resize-canvas', width: Number.POSITIVE_INFINITY, height: 30, anchor: 'center' },
        { kind: 'scale-image', width: 0, height: 30 },
        { kind: 'scale-image', width: 40, height: -1 },
        { kind: 'scale-image', width: Number.NaN, height: 30 },
        { kind: 'crop', x: 0, y: 0, width: 0, height: 10 },
        { kind: 'crop', x: -1, y: 0, width: 10, height: 10 },
        { kind: 'crop', x: 35, y: 0, width: 10, height: 10 },
        { kind: 'crop', x: 0, y: 0, width: 10, height: 10, angle: Math.PI / 2 },
        { kind: 'crop', x: 0, y: 0, width: 10, height: 10, outputSquarePixels: 0 },
      ];

      for (const op of invalidOps) {
        expect(planDocumentGeometry(doc, op)).toEqual({ kind: 'refused', reason: 'invalid-operation' });
      }
    });

    it('preserves odd names across raster, text, vector, group, and adjustment layers through a chained crop -> rotate -> resize', () => {
      const group = createGroupLayer({ id: 'grp', name: ODD_LAYER_NAMES[3], width: 100, height: 80, hasMask: true });
      const raster = createRasterLayer({ id: 'r1', name: ODD_LAYER_NAMES[0], width: 60, height: 40, parentId: group.id, offset: { x: 10, y: 12 }, hasMask: true });
      const textLayer = {
        ...createRasterLayer({ id: 't1', name: ODD_LAYER_NAMES[1], width: 50, height: 20, parentId: group.id, offset: { x: 15, y: 20 } }),
        text: createTextContent(50, 20),
      };
      const vector: VectorContent = {
        shapes: [{
          id: 'shape-1',
          path: shapePathFromRect('rect', { x: 2, y: 2, w: 20, h: 20 }),
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        }],
      };
      const vectorLayer = {
        ...createRasterLayer({ id: 'v1', name: ODD_LAYER_NAMES[2], width: 30, height: 30, offset: { x: 20, y: 10 } }),
        vector,
      };
      const adjustment = {
        ...createAdjustmentLayer({ id: 'a1', name: ODD_LAYER_NAMES[4], width: 100, height: 80, effects: [] }),
        hasMask: true,
      };
      const before = {
        ...createDocument({
          id: 'chain',
          name: ODD_DOCUMENT_NAME,
          width: 100,
          height: 80,
          layers: [group, raster, textLayer, vectorLayer, adjustment],
        }),
        selection: selectionWithPixel(100, 80, 25, 22, 1),
      };

      const cropPlan = planDocumentGeometry(before, { kind: 'crop', x: 10, y: 10, width: 60, height: 40 });
      expect(cropPlan.kind).toBe('planned');
      if (cropPlan.kind !== 'planned') return;
      const afterCrop = materializeDocumentGeometryPlan(cropPlan, before)!;
      expect(afterCrop.selection?.data[12 * 60 + 15]).toBe(1);

      const rotPlan = planDocumentGeometry(afterCrop, { kind: 'rotate-90-cw' });
      expect(rotPlan.kind).toBe('planned');
      if (rotPlan.kind !== 'planned') return;
      const afterRot = materializeDocumentGeometryPlan(rotPlan, afterCrop)!;
      expect(afterRot.width).toBe(40);
      expect(afterRot.height).toBe(60);
      // Pixel (15, 12) in 60x40 under 90 CW lands at (40 - 1 - 12, 15) = (27, 15).
      expect(afterRot.selection?.data[15 * 40 + 27]).toBe(1);

      const resizePlan = planDocumentGeometry(afterRot, { kind: 'resize-canvas', width: 50, height: 70, anchor: 'center' });
      expect(resizePlan.kind).toBe('planned');
      if (resizePlan.kind !== 'planned') return;
      const afterResize = materializeDocumentGeometryPlan(resizePlan, afterRot)!;
      expect(afterResize.name).toBe(ODD_DOCUMENT_NAME);
      expect(afterResize.layers.map((l) => l.name)).toEqual([
        ODD_LAYER_NAMES[3],
        ODD_LAYER_NAMES[0],
        ODD_LAYER_NAMES[1],
        ODD_LAYER_NAMES[2],
        ODD_LAYER_NAMES[4],
      ]);
      // Selection shifted by (+5, +5) -> (32, 20).
      expect(afterResize.selection?.data[20 * 50 + 32]).toBe(1);
      // Editable text and vector layers remain editable without physical resampling.
      expect(afterResize.layers.find((l) => l.id === 't1')?.text).toBe(textLayer.text);
      expect(afterResize.layers.find((l) => l.id === 'v1')?.vector).toBe(vectorLayer.vector);
    });

    it('maintains exact source-to-document correspondence for a rotated raster layer under anisotropic scale followed by rotate-90-cw', () => {
      const raster = createRasterLayer({ id: 'rot', name: 'Rotated', width: 40, height: 20, offset: { x: 20, y: 15 }, rotation: Math.PI / 6 });
      const doc = createDocument({ id: 'aniso', name: 'Aniso', width: 100, height: 80, layers: [raster] });

      const scalePlan = planDocumentGeometry(doc, { kind: 'scale-image', width: 200, height: 40 });
      expect(scalePlan.kind).toBe('planned');
      if (scalePlan.kind !== 'planned') return;
      const scaled = materializeDocumentGeometryPlan(scalePlan, doc)!;
      const scaledLayer = scaled.layers[0]!;
      expect(scaledLayer.quad).toBeDefined();

      const rotPlan = planDocumentGeometry(scaled, { kind: 'rotate-90-cw' });
      expect(rotPlan.kind).toBe('planned');
      if (rotPlan.kind !== 'planned') return;
      const rotated = materializeDocumentGeometryPlan(rotPlan, scaled)!;
      const rotatedLayer = rotated.layers[0]!;

      const origCorners = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }];
      for (const c of origCorners) {
        const p0 = sourceToDocumentPoint(raster, c);
        const pScaled = { x: p0.x * 2, y: p0.y * 0.5 };
        const pExpected = { x: 40 - pScaled.y, y: pScaled.x };
        // Physical scale 40x20 -> 80x10, then physical rotate-90-cw -> 10x80 maps (sx, sy) -> (10 - sy, sx).
        const pActual = sourceToDocumentPoint(rotatedLayer, { x: 10 - c.y * 0.5, y: c.x * 2 });
        expect(pActual.x).toBeCloseTo(pExpected.x, 8);
        expect(pActual.y).toBeCloseTo(pExpected.y, 8);
      }
    });

    it(
      'DEFECT: resize-canvas zeroes a moved adjustment layer mask offset instead of preserving it like group layers (documentGeometry.ts:310)',
      () => {
        const group = {
          ...createGroupLayer({ id: 'grp', name: 'Group', width: 100, height: 50, hasMask: true }),
          offset: { x: 15, y: -10 },
        };
        const adjustment = {
          ...createAdjustmentLayer({ id: 'adj', name: 'Look', width: 100, height: 50, effects: [] }),
          hasMask: true,
          offset: { x: 15, y: -10 },
        };
        const before = createDocument({ id: 'adj-mask', name: 'AdjMask', width: 100, height: 50, layers: [group, adjustment] });

        const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 120, height: 70, anchor: 'center' });
        expect(plan.kind).toBe('planned');
        if (plan.kind !== 'planned') return;

        // Group preserves its mask displacement (15, -10) while the document-grid mask texture shifts by the anchor delta (+10, +10).
        expect(plan.after.layers[0]?.offset).toEqual({ x: 15, y: -10 });
        // Adjustment should preserve its mask displacement identically, not silently zero it to (0, 0).
        expect(plan.after.layers[1]?.offset).toEqual({ x: 15, y: -10 });
      },
    );

    it(
      'DEFECT: buildResizedCanvasDocumentV1 leaves layer.quad untranslated and skips annotations on canvas resize (agentRecipeDocumentBuilders.ts:26-44)',
      () => {
        const quad: LayerQuad = {
          corners: [{ x: 10, y: 10 }, { x: 60, y: 12 }, { x: 58, y: 40 }, { x: 8, y: 38 }],
        };
        const warped = {
          ...createRasterLayer({ id: 'warped', name: 'Warped', width: 50, height: 30, offset: { x: 10, y: 10 } }),
          quad,
          hasMask: true,
          maskLinked: false,
          maskProperties: { offset: { x: 5, y: -3 } },
        };
        const before = createDocument({
          id: 'agent-resize',
          name: 'AgentResize',
          width: 100,
          height: 50,
          layers: [warped],
          annotations: [
            { id: 'pin', x: 20, y: 15, text: 'Pin', createdAt: 1 },
            { id: 'edge', x: 95, y: 45, text: 'Edge', createdAt: 2 },
          ],
        });

        const after = buildResizedCanvasDocumentV1(before, 140, 90, 'center');
        // Center anchor shifts content by (+20, +20).
        const afterCorners = layerDocumentCorners(after.layers[0]!);
        expect(afterCorners[0]).toEqual({ x: 30, y: 30 });
        expect(after.layers[0]?.maskProperties?.offset).toEqual({ x: 5, y: -3 });
        expect(after.annotations[0]).toMatchObject({ x: 40, y: 35 });

        // Shrinking clips annotations that land outside the new canvas.
        const shrunk = buildResizedCanvasDocumentV1(before, 60, 40, 'top-left');
        expect(shrunk.annotations.map((annotation) => annotation.id)).toEqual(['pin']);
      },
    );
  });

  describe('document geometry carries layer styles with the picture', () => {
    function styled(params: Partial<Record<LayerStyleType, Record<string, number | string | boolean>>>): LayerStyle[] {
      return (Object.keys(params) as LayerStyleType[]).map((type) => ({ ...createLayerStyle(type), params: { ...createLayerStyle(type).params, ...params[type] } }));
    }

    function styledDocument() {
      const raster = {
        ...createRasterLayer({ id: 'r', name: 'Photo', width: 400, height: 300 }),
        styles: styled({
          'drop-shadow': { distance: 24, size: 12, angle: 135 },
          'inner-shadow': { distance: 10, size: 6, angle: 30 },
          'outer-glow': { size: 16 },
          'inner-glow': { size: 14 },
          'bevel-emboss': { size: 8, angle: 60, depth: 1.5 },
          stroke: { width: 16, placement: 'inside' },
          'gradient-overlay': { angle: 90 },
        }),
      };
      const group = { ...createGroupLayer({ id: 'g', name: 'Group', width: 400, height: 300 }), styles: styled({ 'drop-shadow': { distance: 40, angle: -45 } }) };
      return createDocument({ id: 'styled', name: 'Styled', width: 400, height: 300, layers: [group, raster] });
    }

    const param = (layer: { styles: readonly LayerStyle[] }, type: LayerStyleType, name: string) => layer.styles.find((style) => style.type === type)?.params[name];

    it('Image Size scales pixel-sized style parameters with the picture and leaves the rest alone', () => {
      const before = styledDocument();
      const snapshot = structuredClone(before.layers.map((layer) => layer.styles));
      const plan = planDocumentGeometry(before, { kind: 'scale-image', width: 40, height: 30 });
      expect(plan.kind).toBe('planned');
      if (plan.kind !== 'planned') return;
      const raster = plan.after.layers[1]!;
      expect(param(raster, 'drop-shadow', 'distance')).toBe(2.4);
      expect(param(raster, 'drop-shadow', 'size')).toBe(1.2);
      expect(param(raster, 'drop-shadow', 'angle')).toBe(135);
      expect(param(raster, 'inner-shadow', 'distance')).toBe(1);
      expect(param(raster, 'outer-glow', 'size')).toBe(1.6);
      expect(param(raster, 'inner-glow', 'size')).toBe(1.4);
      expect(param(raster, 'bevel-emboss', 'size')).toBe(0.8);
      expect(param(raster, 'bevel-emboss', 'depth')).toBe(1.5);
      expect(param(raster, 'stroke', 'width')).toBe(1.6);
      expect(raster.styles.find((style) => style.type === 'stroke')?.params).toEqual({ ...snapshot[1]!.find((style) => style.type === 'stroke')!.params, width: 1.6 });
      expect(param(plan.after.layers[0]!, 'drop-shadow', 'distance')).toBe(4);
      // Undo restores the before snapshot: it must be untouched.
      expect(before.layers.map((layer) => layer.styles)).toEqual(snapshot);
      // Scaling back up restores the original values.
      const back = planDocumentGeometry(plan.after, { kind: 'scale-image', width: 400, height: 300 });
      if (back.kind !== 'planned') throw new Error('expected a plan');
      expect(back.after.layers.map((layer) => layer.styles)).toEqual(snapshot);
    });

    it('Rotate and Flip turn style directions the same way the pixels turn', () => {
      const before = styledDocument();
      const snapshot = structuredClone(before.layers.map((layer) => layer.styles));
      // Direction in document space (x right, y down) as the renderer draws it on bottom-up textures.
      const shadowDir = (deg: number) => ({ x: Math.cos(deg * Math.PI / 180), y: Math.sin(deg * Math.PI / 180) });
      const gradientDir = (deg: number) => ({ x: Math.cos(deg * Math.PI / 180), y: -Math.sin(deg * Math.PI / 180) });
      const turn: Record<'rotate-90-cw' | 'rotate-90-ccw' | 'rotate-180' | 'flip-horizontal' | 'flip-vertical', (v: { x: number; y: number }) => { x: number; y: number }> = {
        'rotate-90-cw': (v) => ({ x: -v.y, y: v.x }),
        'rotate-90-ccw': (v) => ({ x: v.y, y: -v.x }),
        'rotate-180': (v) => ({ x: -v.x, y: -v.y }),
        'flip-horizontal': (v) => ({ x: -v.x, y: v.y }),
        'flip-vertical': (v) => ({ x: v.x, y: -v.y }),
      };
      for (const kind of Object.keys(turn) as (keyof typeof turn)[]) {
        const plan = planDocumentGeometry(before, { kind });
        if (plan.kind !== 'planned') throw new Error('expected a plan');
        plan.after.layers.forEach((layer, index) => {
          for (const style of layer.styles) {
            const original = snapshot[index]!.find((candidate) => candidate.id === style.id)!;
            if (original.params.angle === undefined) {
              expect(style.params).toEqual(original.params);
              continue;
            }
            const dir = style.type === 'gradient-overlay' ? gradientDir : shadowDir;
            const want = turn[kind](dir(Number(original.params.angle)));
            const got = dir(Number(style.params.angle));
            expect(got.x).toBeCloseTo(want.x, 9);
            expect(got.y).toBeCloseTo(want.y, 9);
            expect(Number(style.params.angle)).toBeGreaterThan(-180);
            expect(Number(style.params.angle)).toBeLessThanOrEqual(180);
            expect({ ...style.params, angle: 0 }).toEqual({ ...original.params, angle: 0 });
          }
        });
      }
      const cw = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
      if (cw.kind !== 'planned') throw new Error('expected a plan');
      expect(param(cw.after.layers[1]!, 'drop-shadow', 'angle')).toBe(-135);
      expect(param(cw.after.layers[1]!, 'gradient-overlay', 'angle')).toBe(0);
      const ccw = planDocumentGeometry(cw.after, { kind: 'rotate-90-ccw' });
      if (ccw.kind !== 'planned') throw new Error('expected a plan');
      expect(ccw.after.layers.map((layer) => layer.styles)).toEqual(snapshot);
      expect(before.layers.map((layer) => layer.styles)).toEqual(snapshot);
    });

    it('Canvas Size keeps the styles untouched', () => {
      const before = styledDocument();
      const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 500, height: 300, anchor: 'center' });
      if (plan.kind !== 'planned') throw new Error('expected a plan');
      plan.after.layers.forEach((layer, index) => expect(layer.styles).toBe(before.layers[index]!.styles));
    });
  });
});
