import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  type Layer,
} from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import { tileRectsForDirtyRect } from './gl/rawTextureTileSnapshot';
import {
  INCREMENTAL_FULL_BAIL_RATIO,
  MAX_TRACKED_REGION_EDITS,
  planIncrementalComposite,
  unionDirtyState,
  type DrawableRegionEdit,
  type RegionRect,
} from './compositeDirtyRegion';

function doc(layers: Layer[], width = 1024, height = 768): Document {
  return createDocument({ name: 'plan-test', width, height, layers });
}

function edit(layerId: string, rect: RegionRect, kind: 'layer' | 'mask' = 'layer'): DrawableRegionEdit {
  return { layerId, kind, rect };
}

function raster(id: string, options: Partial<Parameters<typeof createRasterLayer>[0]> = {}): Layer {
  return createRasterLayer({ id, name: id, width: 1024, height: 768, ...options });
}

function withEffects(layer: Layer, types: string[], enabled = true): Layer {
  return {
    ...layer,
    effects: types.map((type) => ({ ...createAdjustmentNode(type as never), enabled })),
  };
}

describe('planIncrementalComposite — mapping and snapping', () => {
  it('snaps an identity-layer edit to the shared 256-px tile grid', () => {
    const document = doc([raster('L')]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 300, y: 300, w: 50, h: 40 })]);

    expect(plan).toEqual({ mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 } });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(plan.mode === 'region' && Object.isFrozen(plan.docRect)).toBe(true);
  });

  it('agrees with tileRectsForDirtyRect for an interior integer rect (pad 0)', () => {
    const document = doc([raster('L')]);
    const rect = { x: 500, y: 130, w: 90, h: 200 };
    const plan = planIncrementalComposite(document, [edit('L', rect)]);

    // Interior rect, no effects: source expansion is exactly 1 texel + 1 doc px.
    const dirty = { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 };
    const tiles = tileRectsForDirtyRect(dirty, document.width, document.height);
    const x0 = Math.min(...tiles.map((tile) => tile.x));
    const y0 = Math.min(...tiles.map((tile) => tile.y));
    const x1 = Math.max(...tiles.map((tile) => tile.x + tile.width));
    const y1 = Math.max(...tiles.map((tile) => tile.y + tile.height));

    expect(plan).toEqual({ mode: 'region', docRect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
  });

  it('maps through the layer offset', () => {
    const document = doc([raster('L', { width: 200, height: 100, offset: { x: 500, y: 400 } })]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 10, h: 10 })]);

    expect(plan.mode).toBe('region');

    if (plan.mode === 'region') {
      expect(plan.docRect.x % 256).toBe(0);
      expect(plan.docRect.y % 256).toBe(0);
      // Contains the offset edit (500..510, 400..410).
      expect(plan.docRect.x).toBeLessThanOrEqual(498);
      expect(plan.docRect.y).toBeLessThanOrEqual(398);
      expect(plan.docRect.x + plan.docRect.w).toBeGreaterThanOrEqual(512);
      expect(plan.docRect.y + plan.docRect.h).toBeGreaterThanOrEqual(411);
    }
  });

  it('maps a 90-degree rotated layer through the display transform', () => {
    const layer = { ...raster('L', { width: 200, height: 100 }), rotation: Math.PI / 2 };
    const document = doc([layer]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 200, h: 100 })]);

    // Rotated AABB is [50,150]x[-50,150]; snapped bounding tile rect is one tile.
    expect(plan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 256, h: 256 } });
  });

  it('scales source-space pads through a display upscale (4x)', () => {
    // Source 100x100 displayed at 400x400: an edit plus its blur pad must map 4x wider.
    const base = raster('L', { width: 400, height: 400, sourceSize: { w: 100, h: 100 } });
    const blurred = withEffects(base, ['gaussian-blur']);
    blurred.effects[0]!.params = { ...blurred.effects[0]!.params, stdDevX: 5, stdDevY: 5 };
    const document = doc([blurred]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 50, y: 50, w: 2, h: 2 })]);

    expect(plan.mode).toBe('region');

    if (plan.mode === 'region') {
      // pad(sigma 5) = half 16 + 1 (+1 texel bleed) = 18 source px -> 32..70 source -> 128..280 doc.
      expect(plan.docRect.x).toBeLessThanOrEqual(128);
      expect(plan.docRect.x + plan.docRect.w).toBeGreaterThanOrEqual(280);
    }
  });

  it('maps a quad layer through its forward homography', () => {
    const quadLayer: Layer = {
      ...raster('L', { width: 100, height: 100 }),
      quad: {
        corners: [
          { x: 300, y: 300 },
          { x: 500, y: 320 },
          { x: 490, y: 500 },
          { x: 310, y: 480 },
        ],
      },
    };
    const document = doc([quadLayer]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 100, h: 100 })]);

    // Full-source edit maps onto the quad; AABB [300,500]x[300,500] snaps to one tile.
    expect(plan).toEqual({ mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 } });
  });

  it('unions multi-layer edits before snapping', () => {
    const document = doc([raster('A'), raster('B', { width: 128, height: 128, offset: { x: 300, y: 40 } })]);
    const plan = planIncrementalComposite(document, [
      edit('A', { x: 4, y: 4, w: 8, h: 8 }),
      edit('B', { x: 0, y: 0, w: 8, h: 8 }),
    ]);

    // A covers ~2..14 and B ~298..310 in doc x: the union spans two tile columns.
    expect(plan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 512, h: 256 } });
  });

  it('skips a mask edit past the effect stack pad (masks apply after effects)', () => {
    const base = raster('L');
    const heavy = withEffects(base, ['gaussian-blur']);
    heavy.effects[0]!.params = { ...heavy.effects[0]!.params, stdDevX: 100, stdDevY: 100 };
    const document = doc([heavy]);
    const rect = { x: 0, y: 0, w: 8, h: 8 };

    const maskPlan = planIncrementalComposite(document, [edit('L', rect, 'mask')]);
    const layerPlan = planIncrementalComposite(document, [edit('L', rect, 'layer')]);

    expect(maskPlan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 256, h: 256 } });
    expect(layerPlan.mode).toBe('region');

    if (layerPlan.mode === 'region') {
      expect(layerPlan.docRect.w).toBeGreaterThan(256); // sigma-100 pyramid reach expands the union
    }
  });

  it('includes a feathered mask edit’s reach across a tile boundary', () => {
    const layer = { ...raster('L'), hasMask: true, maskProperties: { inverted: true, feather: 24 } };
    const document = doc([layer]);
    const rect = { x: 264, y: 380, w: 14, h: 14 };

    expect(planIncrementalComposite(document, [edit('L', rect, 'mask')])).toEqual({
      mode: 'region', docRect: { x: 0, y: 256, w: 512, h: 256 },
    });
    expect(planIncrementalComposite(document, [edit('L', rect)])).toEqual({
      mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 },
    });
  });

  it('recomposites fully when the painted mask moves independently of its layer', () => {
    const layer = { ...raster('L'), hasMask: true, maskProperties: { offset: { x: 285, y: 0 } } };
    const document = doc([layer]);
    const rect = { x: 12, y: 380, w: 14, h: 14 };

    expect(planIncrementalComposite(document, [edit('L', rect, 'mask')]).mode).toBe('full');
    expect(planIncrementalComposite(document, [edit('L', rect)]).mode).toBe('region');
  });

  it('admits an invisible edited layer (replay redraws identically)', () => {
    const document = doc([raster('bg'), { ...raster('L'), visible: false }]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 10, y: 10, w: 4, h: 4 })]);

    expect(plan.mode).toBe('region');
  });

  it('ignores disabled effects on the edited layer', () => {
    const layer = withEffects(raster('L'), ['polar-coords'], false);
    const document = doc([layer]);
    const plan = planIncrementalComposite(document, [edit('L', { x: 10, y: 10, w: 4, h: 4 })]);

    expect(plan.mode).toBe('region');
  });
});

describe('planIncrementalComposite — bail ladder', () => {
  const smallEdit = (id = 'L') => [edit(id, { x: 10, y: 10, w: 4, h: 4 })];

  it('bails layer-missing for an unknown edit target', () => {
    const plan = planIncrementalComposite(doc([raster('L')]), smallEdit('ghost'));
    expect(plan).toEqual({ mode: 'full', reason: 'layer-missing' });
  });

  it('bails own-spatial-unbounded when the edited stack has a warp op', () => {
    const document = doc([withEffects(raster('L'), ['curves', 'polar-coords'])]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'own-spatial-unbounded' });
  });

  it('bails styles-active for any drawn layer with an enabled style', () => {
    const styled = { ...raster('S', { width: 64, height: 64 }), styles: [createLayerStyle('drop-shadow')] };
    const document = doc([styled, raster('L')]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'styles-active' });
  });

  it('bails ancestor-group-effects for an edited layer inside an effected group', () => {
    const group = withEffects(createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, blendMode: 'normal' }), ['gaussian-blur']);
    const child = raster('L', { parentId: 'G' });
    const document = doc([group, child]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'ancestor-group-effects' });
  });

  it('bails ancestor-group-effects even for a NON-ancestor effected group (cold-LRU poisoning guard)', () => {
    const group = withEffects(createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, blendMode: 'normal' }), ['gaussian-blur']);
    const inGroup = raster('other', { parentId: 'G' });
    const document = doc([group, inGroup, raster('L')]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'ancestor-group-effects' });
  });

  it('admits a group with no enabled effects (pass-through and isolated alike)', () => {
    const passThrough = createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768 });
    const isolated = createGroupLayer({ id: 'H', name: 'H', width: 1024, height: 768, blendMode: 'normal' });
    const document = doc([passThrough, raster('a', { parentId: 'G' }), isolated, raster('b', { parentId: 'H' }), raster('L')]);
    expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
  });

  it('bails backdrop-spatial-adjustment for a spatial adjustment layer anywhere in the drawn graph', () => {
    const above = createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('gaussian-blur')] });
    const document = doc([raster('L'), above]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'backdrop-spatial-adjustment' });

    // Below the edited layer is equally inadmissible (out-of-region texels are not the node's backdrop).
    const below = doc([above, raster('L')]);
    expect(planIncrementalComposite(below, smallEdit())).toEqual({ mode: 'full', reason: 'backdrop-spatial-adjustment' });
  });

  it('admits pointwise adjustment layers', () => {
    const curves = createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('curves')] });
    const document = doc([raster('L'), curves]);
    expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
  });

  it('ignores an invisible spatial adjustment layer', () => {
    const hidden = { ...createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('gaussian-blur')] }), visible: false };
    const document = doc([raster('L'), hidden]);
    expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
  });

  it('admits clipping runs', () => {
    const base = raster('base', { width: 256, height: 256, offset: { x: 100, y: 100 } });
    const clipped = { ...raster('c', { width: 256, height: 256, offset: { x: 100, y: 100 } }), clipToBelow: true };
    const document = doc([base, clipped, raster('L')]);
    expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
  });

  it('scans clipped members of a run', () => {
    const base = raster('base');
    const clipped = { ...raster('c'), clipToBelow: true, styles: [createLayerStyle('outer-glow')] };
    const document = doc([base, clipped, raster('L')]);
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'styles-active' });
  });

  it('bails area-over-threshold above the ratio and admits at it', () => {
    const wide = doc([raster('L', { width: 1024, height: 256 })], 1024, 256);
    const half = planIncrementalComposite(wide, [edit('L', { x: 2, y: 2, w: 400, h: 200 })]);
    const over = planIncrementalComposite(wide, [edit('L', { x: 2, y: 2, w: 700, h: 200 })]);

    // 512x256 = exactly half the 1024x256 document — NOT over the threshold.
    expect(INCREMENTAL_FULL_BAIL_RATIO).toBe(0.5);
    expect(half).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 512, h: 256 } });
    expect(over).toEqual({ mode: 'full', reason: 'area-over-threshold' });
  });

  it('bails unsupported-construct for empty and over-cap edit lists', () => {
    const document = doc([raster('L')]);
    expect(planIncrementalComposite(document, [])).toEqual({ mode: 'full', reason: 'unsupported-construct' });

    const flood = Array.from({ length: MAX_TRACKED_REGION_EDITS + 1 }, () => edit('L', { x: 1, y: 1, w: 2, h: 2 }));
    expect(planIncrementalComposite(document, flood)).toEqual({ mode: 'full', reason: 'unsupported-construct' });
  });

  it('bails unsupported-construct for non-raster edit targets', () => {
    const group = createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, hasMask: true });
    const document = doc([group, raster('L', { parentId: 'G' })]);
    expect(planIncrementalComposite(document, [edit('G', { x: 0, y: 0, w: 4, h: 4 }, 'mask')])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
  });

  it('bails unsupported-construct for transient negative preview revisions', () => {
    const document = { ...doc([raster('L')]), revision: -3 };
    expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'unsupported-construct' });
  });

  it('bails unsupported-construct when every edit is degenerate or off-document', () => {
    const document = doc([raster('L')]);
    expect(planIncrementalComposite(document, [edit('L', { x: 5, y: 5, w: 0, h: 10 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
    expect(planIncrementalComposite(document, [edit('L', { x: Number.NaN, y: 0, w: 4, h: 4 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });

    const offCanvas = doc([raster('Far', { width: 64, height: 64, offset: { x: 5000, y: 5000 } }), raster('L')]);
    expect(planIncrementalComposite(offCanvas, [edit('Far', { x: 0, y: 0, w: 8, h: 8 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
  });
});

describe('unionDirtyState', () => {
  it('merges same-key edits into one growing rect (a stroke stays one edit)', () => {
    let state = unionDirtyState(null, edit('L', { x: 10, y: 10, w: 5, h: 5 }));
    state = unionDirtyState(state, edit('L', { x: 30, y: 12, w: 5, h: 5 }));

    expect(state.edits).toHaveLength(1);
    expect(state.edits[0]!.rect).toEqual({ x: 10, y: 10, w: 25, h: 7 });
  });

  it('keeps layer and mask edits of the same layer distinct', () => {
    let state = unionDirtyState(null, edit('L', { x: 0, y: 0, w: 4, h: 4 }, 'layer'));
    state = unionDirtyState(state, edit('L', { x: 8, y: 8, w: 4, h: 4 }, 'mask'));

    expect(state.edits).toHaveLength(2);
  });

  it('freezes the state, the edits, and the rects', () => {
    const state = unionDirtyState(null, edit('L', { x: 0, y: 0, w: 4, h: 4 }));

    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state.edits)).toBe(true);
    expect(Object.isFrozen(state.edits[0])).toBe(true);
    expect(Object.isFrozen(state.edits[0]!.rect)).toBe(true);
  });
});
