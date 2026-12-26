import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/textureFill';
import { maskContourPaths } from '@/lib/selection/maskContourPath';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { commitMovedThing } from './moveThingCommit';
import { depthScaleForMove, estimateGroundHorizon, placedBoxForScale } from './moveThingDepth';
import { buildFilledPatch, buildHoleFillJob, buildThingSprite, closeShadowGap, computeShadowAlpha } from './moveThingExtraction';

function createFakeBridge(): LayerResourceBridge & {
  readonly installed: Map<string, { w: number; h: number; bytes: Uint8Array }>;
  readonly disposed: string[];
} {
  const installed = new Map<string, { w: number; h: number; bytes: Uint8Array }>();
  const disposed: string[] = [];
  return {
    installed,
    disposed,
    createLayer: vi.fn(),
    installLayerPixelsChecked: vi.fn((layer, w, h, pixels) => {
      installed.set(layer.id, { w, h, bytes: pixels.slice() });
      return true;
    }),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn((id) => {
      installed.delete(id);
      disposed.push(id);
    }),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
    applyImage: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null),
    getPerfStats: vi.fn(() => null),
    runBenchmark: vi.fn(() => null),
  };
}

describe('Move a Thing — depth scaling', () => {
  it('shrinks when dragged toward the back and enlarges toward the front on receding ground', () => {
    // Synthetic room with bright wall in the top third and darker receding floor below.
    const W = 200, H = 200;
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      const floor = y >= 70;
      for (let x = 0; x < W; x += 1) {
        const p = (y * W + x) * 4;
        const v = floor ? 110 : 225;
        data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
      }
    }
    const horizon = estimateGroundHorizon({ width: W, height: H, data }, W, H, 160);
    expect(horizon.hasRecedingGround).toBe(true);
    expect(horizon.horizonY).toBeLessThan(120);

    // Off by default -> scale is always 1.
    expect(depthScaleForMove(160, 110, horizon, false)).toBe(1);
    // Pulled toward back -> smaller.
    const backScale = depthScaleForMove(160, 110, horizon, true);
    expect(backScale).toBeLessThan(0.75);
    expect(backScale).toBeGreaterThan(0.25);
    // Pulled toward front -> larger.
    const frontScale = depthScaleForMove(160, 195, horizon, true);
    expect(frontScale).toBeGreaterThan(1.2);

    // Foot anchor stays planted at (footX + dx, footY + dy).
    const placed = placedBoxForScale({ x: 80, y: 120, w: 40, h: 40 }, 100, 160, 20, -40, 0.5);
    expect(placed.w).toBeCloseTo(20);
    expect(placed.h).toBeCloseTo(20);
    expect(placed.x + placed.w / 2).toBeCloseTo(120);
    expect(placed.y + placed.h).toBeCloseTo(120);
  });

  it('keeps original size on a uniform flat-lay surface', () => {
    const W = 120, H = 120;
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      data[i * 4] = 180; data[i * 4 + 1] = 180; data[i * 4 + 2] = 180; data[i * 4 + 3] = 255;
    }
    const horizon = estimateGroundHorizon({ width: W, height: H, data }, W, H, 80);
    expect(horizon.hasRecedingGround).toBe(false);
    expect(depthScaleForMove(80, 40, horizon, true)).toBe(1);
  });
});

describe('Move a Thing — sprite, shadow and hole extraction', () => {
  it('carries cast shadow as darkening alpha and expands the hole over both object and shadow', () => {
    const W = 80, H = 80;
    const data = new Uint8Array(W * H * 4);
    const mask = new Float32Array(W * H);
    const shadow = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = y * W + x;
        const p = i * 4;
        const inObj = x >= 25 && x < 45 && y >= 20 && y < 40;
        const inShadow = !inObj && x >= 25 && x < 55 && y >= 40 && y < 52;
        if (inObj) {
          mask[i] = 1;
          data[p] = 200; data[p + 1] = 60; data[p + 2] = 50; data[p + 3] = 255;
        } else if (inShadow) {
          shadow[i] = 255;
          // 50% darker than the 200-luma table.
          data[p] = 120; data[p + 1] = 120; data[p + 2] = 120; data[p + 3] = 255;
        } else {
          data[p] = 200; data[p + 1] = 200; data[p + 2] = 200; data[p + 3] = 255;
        }
      }
    }

    const shadowAlpha = computeShadowAlpha({ width: W, height: H, data }, mask, shadow);
    const sprite = buildThingSprite({ width: W, height: H, data }, mask, shadowAlpha);
    expect(sprite).not.toBeNull();
    expect(sprite!.hasShadow).toBe(true);
    // Sprite includes both object and shadow underneath, while foot stays at bottom of object core (y = 40).
    expect(sprite!.rect.y + sprite!.rect.h).toBeGreaterThanOrEqual(52);
    expect(sprite!.footY).toBe(40);
    // Pure shadow pixel in sprite has dark RGB (0,0,0) and positive darkening alpha.
    const sy = 45 - sprite!.rect.y;
    const sx = 40 - sprite!.rect.x;
    const sp = (sy * sprite!.rect.w + sx) * 4;
    expect(sprite!.rgba[sp]).toBe(0);
    expect(sprite!.rgba[sp + 3]!).toBeGreaterThan(60);

    // Hole covers both object and shadow so neither remains behind.
    const job = buildHoleFillJob({ width: W, height: H, data }, mask, shadow);
    expect(job).not.toBeNull();
    expect(job!.changed.y + job!.changed.h).toBeGreaterThanOrEqual(52);
    const filled = new Uint8ClampedArray(job!.original.length);
    filled.fill(200);
    const patch = buildFilledPatch(job!, filled);
    expect(patch.rect).toEqual(job!.changed);
    expect(patch.rgba.length).toBe(patch.rect.w * patch.rect.h * 4);
  });

  it('feathers hole coverage smoothly with no single-pixel cliff and marks the full feather band as FILL_HOLE', () => {
    const W = 160, H = 160;
    const data = new Uint8Array(W * H * 4).fill(255);
    const mask = new Float32Array(W * H);
    for (let y = 55; y < 105; y += 1) {
      for (let x = 55; x < 105; x += 1) mask[y * W + x] = 1;
    }
    const job = buildHoleFillJob({ width: W, height: H, data }, mask, null, { rimOverride: 4 });
    expect(job).not.toBeNull();
    const { changed, region, coverage, state } = job!;

    // Every pixel inside the object core has full 1.0 coverage (zero ghosting).
    for (let y = 55; y < 105; y += 1) {
      for (let x = 55; x < 105; x += 1) {
        expect(coverage[(y - changed.y) * changed.w + (x - changed.x)]).toBe(1);
      }
    }

    // No single-pixel alpha cliff anywhere on straight edges or corners.
    let maxStep = 0;
    for (let y = 0; y < changed.h; y += 1) {
      for (let x = 1; x < changed.w; x += 1) {
        maxStep = Math.max(maxStep, Math.abs(coverage[y * changed.w + x]! - coverage[y * changed.w + x - 1]!));
      }
    }
    for (let y = 1; y < changed.h; y += 1) {
      for (let x = 0; x < changed.w; x += 1) {
        maxStep = Math.max(maxStep, Math.abs(coverage[y * changed.w + x]! - coverage[(y - 1) * changed.w + x]!));
      }
    }
    expect(maxStep).toBeLessThan(0.25);

    // Every feathered pixel with positive coverage is marked FILL_HOLE so the fill spans the transition.
    const offX = changed.x - region.x;
    const offY = changed.y - region.y;
    let featheredHolePixels = 0;
    for (let y = 0; y < changed.h; y += 1) {
      for (let x = 0; x < changed.w; x += 1) {
        const cov = coverage[y * changed.w + x]!;
        if (cov > 0.01 && cov < 0.99) {
          featheredHolePixels += 1;
          expect(state[(offY + y) * region.w + (offX + x)]).toBe(FILL_HOLE);
        }
      }
    }
    expect(featheredHolePixels).toBeGreaterThan(100);
  });

  it('falls back to alpha >= 1 surround pixels on semi-transparent layers and preserves rectangular contours', () => {
    const W = 100, H = 100;
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      data[i * 4] = 160; data[i * 4 + 1] = 160; data[i * 4 + 2] = 160; data[i * 4 + 3] = 180;
    }
    const mask = new Float32Array(W * H);
    for (let y = 30; y < 70; y += 1) for (let x = 20; x < 80; x += 1) mask[y * W + x] = 1;

    const job = buildHoleFillJob({ width: W, height: H, data }, mask, null, { rimOverride: 2 });
    expect(job).not.toBeNull();
    expect(job!.state.some((v) => v === FILL_KNOWN)).toBe(true);

    // Corner-preserving contour keeps a rectangle rectangular instead of collapsing corners into a diamond.
    const paths = maskContourPaths(mask, W, H, 768, { docWidth: 1000, docHeight: 1000 });
    expect(paths).toHaveLength(1);
    const coords = [...paths[0]!.d.matchAll(/[ML]([\d.]+) ([\d.]+)/gu)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(coords.some(([x, y]) => x! < 230 && y! < 330)).toBe(true);
    expect(coords.some(([x, y]) => x! > 770 && y! > 670)).toBe(true);
  });

  it('closes a narrow contact pocket between object and shadow without filling an unrelated handle cutout', () => {
    const W = 120, H = 120;
    const obj = new Float32Array(W * H);
    const shadow = new Uint8Array(W * H);
    // Solid mug body with an enclosed handle loop near the top-right (far from the cast shadow).
    for (let y = 20; y < 70; y += 1) for (let x = 25; x < 75; x += 1) obj[y * W + x] = 1;
    for (let y = 26; y < 44; y += 1) for (let x = 75; x < 92; x += 1) obj[y * W + x] = 1;
    for (let y = 30; y < 40; y += 1) for (let x = 77; x < 88; x += 1) obj[y * W + x] = 0; // mug handle hole
    // Cast shadow underneath with a 3 px enclosed contact pocket at y = 70..72, x = 40..60.
    for (let y = 70; y < 86; y += 1) {
      for (let x = 32; x < 82; x += 1) {
        const inPocket = y < 73 && x >= 40 && x < 60;
        if (!inPocket) shadow[y * W + x] = 255;
      }
    }
    const closed = closeShadowGap(obj, shadow, W, H);
    expect(closed[71 * W + 50]).toBe(255); // contact pocket closed
    expect(closed[35 * W + 82]).toBe(0); // mug handle hole untouched
  });
});

describe('Move a Thing — single-step History & Undo', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  it('commits Move as two layers above untouched photo in one Undo step, and Option-Copy as one layer with no hole', () => {
    const bridge = createFakeBridge();
    const base = createRasterLayer({ id: 'photo-base', name: 'Photo', width: 100, height: 100 });
    const doc = createDocument({ id: 'doc-move', name: 'Test', width: 100, height: 100, layers: [base], activeLayerId: base.id });
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setDocument(doc);

    const sprite = {
      rect: { x: 20, y: 20, w: 24, h: 24 },
      rgba: new Uint8Array(24 * 24 * 4).fill(255),
      footX: 32,
      footY: 44,
      hasShadow: false,
    };
    const filledPatch = {
      rect: { x: 18, y: 18, w: 28, h: 28 },
      rgba: new Uint8Array(28 * 28 * 4).fill(200),
    };

    const moveRes = commitMovedThing({
      beforeDocument: useEditorStore.getState().document!,
      bridge,
      sprite,
      placement: { x: 50, y: 10, w: 18, h: 18 },
      filledPatch,
      isCopy: false,
    });
    expect(moveRes.ok).toBe(true);
    if (!moveRes.ok) return;

    const afterMove = useEditorStore.getState().document!;
    // Bottom photo untouched, filled layer middle, moved thing top.
    expect(afterMove.layers.map((l) => l.name)).toEqual(['Photo', 'Filled background', 'Moved thing']);
    expect(afterMove.layers[0]).toBe(base);
    expect(afterMove.activeLayerId).toBe(moveRes.thingLayerId);
    // Perspective scaling keeps full source pixels in sourceSize and updates displayed size.
    const movedLayer = afterMove.layers[2]!;
    expect(movedLayer.sourceSize).toEqual({ w: 24, h: 24 });
    expect(movedLayer.size).toEqual({ w: 18, h: 18 });
    expect(movedLayer.offset).toEqual({ x: 50, y: 10 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(bridge.installed.has(moveRes.thingLayerId)).toBe(true);
    expect(bridge.installed.has(moveRes.filledLayerId!)).toBe(true);

    // One Undo removes both layers and disposes both GPU textures.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(bridge.installed.size).toBe(0);

    // Redo restores both layers and reinstalls their textures.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
    expect(bridge.installed.size).toBe(2);

    // Undo back and test Option-Copy: only one layer added, no hole layer.
    useEditorStore.getState().undo();
    const copyRes = commitMovedThing({
      beforeDocument: useEditorStore.getState().document!,
      bridge,
      sprite,
      placement: { x: 60, y: 20, w: 24, h: 24 },
      filledPatch: null,
      isCopy: true,
    });
    expect(copyRes.ok).toBe(true);
    if (!copyRes.ok) return;
    expect(copyRes.filledLayerId).toBeNull();
    expect(useEditorStore.getState().document!.layers.map((l) => l.name)).toEqual(['Photo', 'Copied thing']);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);

    // Move without a filled background patch must fail cleanly instead of silently committing a Copy.
    const missingFill = commitMovedThing({
      beforeDocument: useEditorStore.getState().document!,
      bridge,
      sprite,
      placement: { x: 60, y: 20, w: 24, h: 24 },
      filledPatch: null,
      isCopy: false,
    });
    expect(missingFill).toEqual({ ok: false, reason: 'failed' });
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
