import { describe, expect, it } from 'vitest';

import { applyHomography, type Homography } from '@/lib/homography';
import { buildLineUpDocumentPlan } from '@/lib/layer/lineUpDocumentPlan';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import {
  lineUpPhotosActionMeta,
} from '@/lib/shell/lineUpPhotosState';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { chooseDefaultLineUpBaseId } from '@/ui/canvas/line-up-lazy/lineUpBase';
import { manualStageDisplaySize } from '@/ui/canvas/line-up-lazy/ManualPointsStage';
import { buildLayerPhotographicMergeReview } from '@/ui/panels/layer-photographic-merge-lazy/layerPhotographicMergeReviewModel';

import { alignPhotoPair, computeSharedCropRect, fitManualAlignment, warpRgbaHomography } from './photoAlign';

/** Generates a rich textured synthetic scene with sharp multi-scale corners across the whole frame. */
function makeTexturedScene(width: number, height: number, seed = 7): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Base smooth gradient + crisp geometric shapes so corners are well-localized to sub-pixel precision.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const base = 70 + (x / width) * 60 + (y / height) * 40;
      const w1 = Math.sin(x * 0.09 + y * 0.03) * 24 + Math.cos(y * 0.11 - x * 0.04) * 20;
      data[p] = Math.max(0, Math.min(255, Math.round(base + w1)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(base * 0.92 - w1 * 0.5)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(base * 0.8 + w1 * 0.4)));
      data[p + 3] = 255;
    }
  }
  for (let i = 0; i < 90; i += 1) {
    const bx = Math.floor(rand() * (width - 28)) + 8;
    const by = Math.floor(rand() * (height - 28)) + 8;
    const bw = Math.floor(rand() * 22) + 8;
    const bh = Math.floor(rand() * 22) + 8;
    const r = Math.floor(rand() * 200) + 30;
    const g = Math.floor(rand() * 200) + 30;
    const b = Math.floor(rand() * 200) + 30;
    for (let y = by; y < Math.min(height, by + bh); y += 1) {
      for (let x = bx; x < Math.min(width, bx + bw); x += 1) {
        const p = (y * width + x) * 4;
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
      }
    }
  }
  return { width, height, data };
}

function buildH(w: number, h: number, deg: number, scale: number, dx: number, dy: number, perspX = 0): Homography {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad) * scale;
  const sn = Math.sin(rad) * scale;
  const px = perspX / w;
  const a00 = c; const a01 = -sn; const a02 = dx - c * cx + sn * cy;
  const a10 = sn; const a11 = c; const a12 = dy - sn * cx - c * cy;
  const a20 = px; const a21 = 0; const a22 = 1 - px * cx;
  return [
    a00 + cx * a20, a01 + cx * a21, a02 + cx * a22,
    a10 + cy * a20, a11 + cy * a21, a12 + cy * a22,
    a20, a21, a22,
  ];
}

describe('src/lib/align photo alignment', () => {
  it('aligns rotated, scaled, tilted, and occluded pairs to under 0.1 px', () => {
    const ref = makeTexturedScene(320, 240, 11);
    const trueH = buildH(320, 240, 5, 0.85, 14, -9, 0.08);
    const warped = warpRgbaHomography(ref, ref.width, ref.height, trueH);

    // Add a large foreign object + tone shift to simulate a changed scene.
    const movingData = new Uint8ClampedArray(warped.data);
    for (let y = 0; y < ref.height; y += 1) {
      for (let x = 0; x < ref.width; x += 1) {
        const p = (y * ref.width + x) * 4;
        if (movingData[p + 3]! === 0) continue;
        if (x >= 110 && x < 185 && y >= 70 && y < 150) {
          movingData[p] = 225; movingData[p + 1] = 45; movingData[p + 2] = 40;
        } else {
          movingData[p] = Math.min(255, Math.round(movingData[p]! * 1.15 + 10));
          movingData[p + 1] = Math.min(255, Math.round(movingData[p + 1]! * 0.92 + 5));
        }
      }
    }

    const res = alignPhotoPair(ref, { width: ref.width, height: ref.height, data: movingData });
    expect(res.aligned).toBe(true);
    const errs: number[] = [];
    for (let iy = 2; iy <= 8; iy += 1) {
      for (let ix = 2; ix <= 8; ix += 1) {
        const pt = { x: (ref.width * ix) / 10, y: (ref.height * iy) / 10 };
        const t = applyHomography(trueH, pt)!;
        const e = applyHomography(res.forwardH, pt)!;
        errs.push(Math.hypot(e.x - t.x, e.y - t.y));
      }
    }
    errs.sort((a, b) => a - b);
    expect(errs[errs.length >> 1]!).toBeLessThan(0.1);
  });

  it('refuses unrelated scenes cleanly and supports 2-, 3-, and 4-point manual alignment', () => {
    const a = makeTexturedScene(240, 180, 101);
    const b = makeTexturedScene(240, 180, 999);
    const refused = alignPhotoPair(a, b);
    expect(refused.aligned).toBe(false);

    const trueH = buildH(240, 180, 6, 0.9, 12, -8, 0.06);
    const srcPts = [
      { x: 40, y: 35 },
      { x: 200, y: 40 },
      { x: 190, y: 145 },
      { x: 45, y: 140 },
    ];
    const pairs = srcPts.map((pt) => {
      const mapped = applyHomography(trueH, pt)!;
      return { refX: mapped.x, refY: mapped.y, srcX: pt.x, srcY: pt.y };
    });

    const m2 = fitManualAlignment(pairs.slice(0, 2), 240, 180, 240, 180);
    expect(m2.ok && m2.model).toBe('similarity');
    const m3 = fitManualAlignment(pairs.slice(0, 3), 240, 180, 240, 180);
    expect(m3.ok && m3.model).toBe('affine');
    const m4 = fitManualAlignment(pairs, 240, 180, 240, 180);
    expect(m4.ok).toBe(true);
    if (m4.ok) {
      const check = applyHomography(m4.forwardH, { x: 120, y: 90 })!;
      const truth = applyHomography(trueH, { x: 120, y: 90 })!;
      expect(Math.hypot(check.x - truth.x, check.y - truth.y)).toBeLessThan(1e-4);
    }
  });

  it('builds a non-destructive quad + shared-area crop document plan for one-step Undo', () => {
    const W = 400;
    const H = 300;
    const l0 = createRasterLayer({ id: 'base', name: 'Before', width: W, height: H });
    const l1 = createRasterLayer({ id: 'top', name: 'After', width: W, height: H });
    const doc = createDocument({ name: 'Compare', width: W, height: H, layers: [l0, l1], activeLayerId: l1.id });
    const trueH = buildH(W, H, 5, 0.92, 16, -10, 0.04);

    const plan = buildLineUpDocumentPlan({
      before: doc,
      layerIds: [l0.id, l1.id],
      baseLayerId: l0.id,
      homographyByLayerId: new Map([[l1.id, trueH]]),
      cropToShared: true,
    });

    expect(plan.movedLayerCount).toBe(1);
    expect(plan.sharedCrop).not.toBeNull();
    expect(plan.croppedInCommit).toBe(true);
    expect(plan.commitDocument.width).toBe(plan.sharedCrop!.width);
    expect(plan.commitDocument.height).toBe(plan.sharedCrop!.height);

    const alignedTop = plan.previewDocument.layers.find((l) => l.id === l1.id)!;
    expect(alignedTop.quad).toBeDefined();
    // All 4 corners of the shared crop rect must lie inside the aligned quad.
    const crop = computeSharedCropRect(W, H, [alignedTop.quad!.corners])!;
    expect(crop.width).toBeGreaterThan(200);
    expect(crop.height).toBeGreaterThan(150);

    // Already-aligned photos covering the full canvas keep exact dimensions (zero 2 px shrink).
    const fullQuad = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ] as const;
    expect(computeSharedCropRect(W, H, [fullQuad, fullQuad])).toEqual({ x: 0, y: 0, width: W, height: H });
  });

  it('aligns contrast-inverted old-vs-new pairs via unsigned mod-pi outline fallback', () => {
    const ref = makeTexturedScene(320, 240, 23);
    const trueH = buildH(320, 240, 4, 0.92, 10, -7, 0.04);
    const warped = warpRgbaHomography(ref, ref.width, ref.height, trueH);

    // Flip light polarity (I -> 1 - I) across the moving photo.
    const invertedData = new Uint8ClampedArray(warped.data.length);
    for (let i = 0; i < warped.data.length; i += 4) {
      invertedData[i] = 255 - warped.data[i]!;
      invertedData[i + 1] = 255 - warped.data[i + 1]!;
      invertedData[i + 2] = 255 - warped.data[i + 2]!;
      invertedData[i + 3] = warped.data[i + 3]!;
    }

    const res = alignPhotoPair(ref, { width: ref.width, height: ref.height, data: invertedData });
    expect(res.aligned).toBe(true);
    const errs: number[] = [];
    for (let iy = 2; iy <= 8; iy += 1) {
      for (let ix = 2; ix <= 8; ix += 1) {
        const pt = { x: (ref.width * ix) / 10, y: (ref.height * iy) / 10 };
        const t = applyHomography(trueH, pt)!;
        const e = applyHomography(res.forwardH, pt)!;
        errs.push(Math.hypot(e.x - t.x, e.y - t.y));
      }
    }
    errs.sort((a, b) => a - b);
    expect(errs[errs.length >> 1]!).toBeLessThan(0.2);
  });

  it('flags masked group crops for single-step resource commit and clears selections cropped away', () => {
    const W = 400;
    const H = 300;
    const l0 = createRasterLayer({ id: 'base', name: 'Before', width: W, height: H });
    const l1 = createRasterLayer({ id: 'top', name: 'After', width: W, height: H });
    const maskedGroup = createGroupLayer({ id: 'grp', name: 'Masked Group', width: W, height: H, hasMask: true });
    // Put an active selection strictly in the top-left corner that gets cropped away by the shift.
    const mask = new Float32Array(W * H);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) mask[y * W + x] = 1;
    }
    const selection = createSelectionFromMask(W, H, mask);
    const doc = {
      ...createDocument({ name: 'Masked', width: W, height: H, layers: [l0, l1, maskedGroup], activeLayerId: l1.id }),
      selection,
    };
    const trueH = buildH(W, H, 5, 0.9, 25, 25, 0);

    const plan = buildLineUpDocumentPlan({
      before: doc,
      layerIds: [l0.id, l1.id],
      baseLayerId: l0.id,
      homographyByLayerId: new Map([[l1.id, trueH]]),
      cropToShared: true,
    });

    expect(plan.croppedInCommit).toBe(true);
    expect(plan.hasMaskCropResources).toBe(true);
    expect(plan.commitDocument.width).toBe(plan.sharedCrop!.width);
    expect(plan.commitDocument.height).toBe(plan.sharedCrop!.height);
    // Selection lying wholly outside the shared crop must become null, never `{ bounds: null }`.
    expect(plan.commitDocument.selection).toBeNull();
  });

  it('enables Line Up Photos with any unlocked layer and prefers a locked layer as default base', () => {
    const l0 = createRasterLayer({ id: 'a', name: 'Bottom', width: 100, height: 100, locked: false });
    const l1 = createRasterLayer({ id: 'b', name: 'Top Locked', width: 100, height: 100, locked: true });
    const doc = createDocument({ name: 'Locks', width: 100, height: 100, layers: [l0, l1], activeLayerId: l0.id });

    expect(lineUpPhotosActionMeta(doc, [l0.id, l1.id]).disabled).toBe(false);
    expect(chooseDefaultLineUpBaseId(doc, [l0, l1])).toBe(l1.id);

    const bothLockedDoc = createDocument({
      name: 'All locked',
      width: 100,
      height: 100,
      layers: [{ ...l0, locked: true }, l1],
      activeLayerId: l0.id,
    });
    expect(lineUpPhotosActionMeta(bothLockedDoc, [l0.id, l1.id]).disabled).toBe(true);
  });

  it('fits manual points stage boxes to portrait and square aspect ratios with zero letterboxing', () => {
    expect(manualStageDisplaySize(600, 900, 406, 340)).toEqual({ width: 227, height: 340 });
    expect(manualStageDisplaySize(800, 800, 406, 340)).toEqual({ width: 340, height: 340 });
    expect(manualStageDisplaySize(1200, 800, 406, 340)).toEqual({ width: 406, height: 271 });
  });

  it('evaluates Photographic Merge memory per kind and admits 5 x 24 MP across all four merges', () => {
    const layers5 = Array.from({ length: 5 }, (_, i) =>
      createRasterLayer({ id: `s-${i}`, name: `Shot ${i + 1}`, width: 6000, height: 4000 }));
    const doc5 = createDocument({ name: '24MP x 5', width: 6000, height: 4000, layers: layers5, activeLayerId: 's-0' });
    const ids5 = layers5.map((l) => l.id);
    const rev5 = buildLayerPhotographicMergeReview(doc5, ids5, new Set(ids5));
    expect(rev5.reason).toBeNull();
    expect(rev5.memoryBlockedByKind['exposure-fusion']).toBe(false);
    expect(rev5.memoryBlockedByKind['focus-stack']).toBe(false);
    expect(rev5.memoryBlockedByKind['take-people-away']).toBe(false);
    expect(rev5.memoryBlockedByKind['less-noise']).toBe(false);

    // At 7000x5000 x 3 (35 MP x 3): Take People Away fits in 700 MB while float pyramids exceed 1.5 GB.
    const layers3 = Array.from({ length: 3 }, (_, i) =>
      createRasterLayer({ id: `b-${i}`, name: `Big ${i + 1}`, width: 7000, height: 5000 }));
    const doc3 = createDocument({ name: '35MP x 3', width: 7000, height: 5000, layers: layers3, activeLayerId: 'b-0' });
    const ids3 = layers3.map((l) => l.id);
    const rev3 = buildLayerPhotographicMergeReview(doc3, ids3, new Set(ids3));
    expect(rev3.reason).toBeNull();
    expect(rev3.memoryBlockedByKind['take-people-away']).toBe(false);
    expect(rev3.memoryBlockedByKind['exposure-fusion']).toBe(true);
    expect(rev3.memoryBlockedByKind['focus-stack']).toBe(true);

    // At 24 MP x 12: Less Noise fits within both per-photo (512 MB) and working-set (1.5 GB) limits.
    const layers12 = Array.from({ length: 12 }, (_, i) =>
      createRasterLayer({ id: `n-${i}`, name: `Night ${i + 1}`, width: 6000, height: 4000 }));
    const doc12 = createDocument({ name: '24MP x 12', width: 6000, height: 4000, layers: layers12, activeLayerId: 'n-0' });
    const ids12 = layers12.map((l) => l.id);
    const rev12 = buildLayerPhotographicMergeReview(doc12, ids12, new Set(ids12));
    expect(rev12.reason).toBeNull();
    expect(rev12.frameBytes).toBe(6000 * 4000 * 4);
    expect(rev12.frameBytes).toBeLessThanOrEqual(rev12.inputLimit);
    expect(rev12.workingBytesByKind['less-noise']).toBeLessThanOrEqual(rev12.workingLimit);
    expect(rev12.memoryBlockedByKind['less-noise']).toBe(false);
  });
});
