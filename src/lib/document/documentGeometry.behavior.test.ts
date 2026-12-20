import { describe, expect, it } from 'vitest';

import {
  buildResizedCanvasDocumentV1,
} from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { layerDocumentCorners, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createDocument } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  createTextContent,
  type LayerQuad,
  type LayerStyle,
  type LayerStyleType,
} from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent } from '@/model/VectorContent';

import {
  materializeDocumentGeometryPlan,
  planDocumentGeometry,
  type DocumentGeometryOperation,
} from './documentGeometry';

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
