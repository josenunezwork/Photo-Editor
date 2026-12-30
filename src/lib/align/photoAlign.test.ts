import { describe, expect, it } from 'vitest';

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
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

import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { gaussianBlurPlane } from '@/lib/pixelOps/imagePyramid';
import { isExposureConsistentPair, warpRgbaFast } from './exposureBracketAlign';
import { alignFocusPairNgf } from './focusStackAlign';
import {
  alignForPhotographicMerge,
  alignPhotoPair,
  alignPhotoStack,
  computeSharedCropRect,
  fitManualAlignment,
  warpRgbaHomography,
} from './photoAlign';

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

  it('keeps stationary focus stacks exact identity, aligns handheld focus-breathing stacks, and refuses unrelated shots', () => {
    const W = 280;
    const H = 200;
    const bg = makeTexturedScene(W, H, 37);
    const blurRgb = (src: RgbaImage, sigma: number): RgbaImage => {
      if (sigma < 0.2) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
      const n = src.width * src.height;
      const out = new Uint8ClampedArray(src.data.length);
      for (let c = 0; c < 3; c += 1) {
        const ch = new Float32Array(n);
        for (let i = 0; i < n; i += 1) ch[i] = src.data[i * 4 + c]! / 255;
        const bl = gaussianBlurPlane({ width: src.width, height: src.height, data: ch }, sigma).data;
        for (let i = 0; i < n; i += 1) out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(bl[i]! * 255)));
      }
      for (let i = 0; i < n; i += 1) out[i * 4 + 3] = 255;
      return { width: src.width, height: src.height, data: out };
    };
    const makeFocusSlice = (focusIdx: number): RgbaImage => {
      // Three depth zones (left, middle, right) blurred proportionally to focus distance.
      const s0 = blurRgb(bg, Math.abs(focusIdx - 0) * 2.2);
      const s1 = blurRgb(bg, Math.abs(focusIdx - 1) * 2.2);
      const s2 = blurRgb(bg, Math.abs(focusIdx - 2) * 2.2);
      const data = new Uint8ClampedArray(bg.data.length);
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const src = x < 95 ? s0.data : x < 185 ? s1.data : s2.data;
          const p = (y * W + x) * 4;
          data[p] = src[p]!; data[p + 1] = src[p + 1]!; data[p + 2] = src[p + 2]!; data[p + 3] = 255;
        }
      }
      return { width: W, height: H, data };
    };

    const stationary = [0, 1, 2, 3].map(makeFocusSlice);
    const statMerge = alignForPhotographicMerge('focus-stack', stationary);
    expect(statMerge.unalignedIndices).toEqual([]);
    expect(statMerge.notice).toBeUndefined();
    // Tripod/stationary focus stack must not bend adjacent slices: every adjacent pair stays under 0.5 px.
    const corners = [
      { x: 24, y: 24 },
      { x: W - 24, y: 24 },
      { x: W - 24, y: H - 24 },
      { x: 24, y: H - 24 },
    ];
    for (let i = 0; i < stationary.length - 1; i += 1) {
      const pair = alignFocusPairNgf(stationary[i]!, stationary[i + 1]!);
      for (const pt of corners) {
        const est = applyHomography(pair.backwardH, pt)!;
        expect(Math.hypot(est.x - pt.x, est.y - pt.y)).toBeLessThan(0.5);
      }
    }

    // Identical stationary shots must snap to exact identity (same image references, zero warp).
    const exactTripod = alignForPhotographicMerge('focus-stack', [bg, bg, bg]);
    expect(exactTripod.unalignedIndices).toEqual([]);
    for (let i = 0; i < 3; i += 1) expect(exactTripod.images[i] === bg).toBe(true);

    // Handheld focus-breathing stack: each slice shifted, rotated, and slightly scaled.
    const poses: readonly Homography[] = [
      buildH(W, H, -0.5, 0.992, -3.5, 2.8),
      buildH(W, H, -0.2, 0.996, -1.6, 1.2),
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
      buildH(W, H, 0.4, 1.005, 3.2, -2.4),
    ];
    const handheld = stationary.map((img, i) => (i === 2 ? img : warpRgbaHomography(img, W, H, poses[i]!)));
    const hhAligned = alignForPhotographicMerge('focus-stack', handheld);
    expect(hhAligned.unalignedIndices).toEqual([]);
    expect(hhAligned.referenceIndex).toBe(2);
    expect(hhAligned.notice).toBeUndefined();
    // Adjacent pair registration recovers focus-breathing similarity to < 0.5 px at corners.
    const pair23 = alignFocusPairNgf(handheld[2]!, handheld[3]!);
    expect(pair23.aligned).toBe(true);
    const expectedBack23 = invertHomography(poses[3]!)!;
    for (const pt of corners) {
      const truth = applyHomography(expectedBack23, pt)!;
      const est = applyHomography(pair23.backwardH, pt)!;
      expect(Math.hypot(est.x - truth.x, est.y - truth.y)).toBeLessThan(0.5);
    }

    // Unrelated photos must be refused with a plain sentence and left unbent.
    const unrelatedA = makeTexturedScene(W, H, 211);
    const unrelatedB = makeTexturedScene(W, H, 887);
    const refused = alignForPhotographicMerge('focus-stack', [unrelatedA, unrelatedB]);
    expect(refused.unalignedIndices.length).toBeGreaterThan(0);
    expect(refused.notice).toBeTruthy();
    expect(refused.images[0] === unrelatedA).toBe(true);
    expect(refused.images[1] === unrelatedB).toBe(true);

    // Differently sized inputs must center `(u, v)` on `mov` rather than `base`.
    const smallW = 240;
    const smallH = 170;
    const cropShiftX = (W - smallW) * 0.5 + 3.5;
    const cropShiftY = (H - smallH) * 0.5 - 2.5;
    const cropH: Homography = [1, 0, cropShiftX, 0, 1, cropShiftY, 0, 0, 1];
    const croppedMov = warpRgbaHomography(bg, smallW, smallH, cropH);
    const diffSizePair = alignFocusPairNgf(bg, croppedMov);
    expect(diffSizePair.aligned).toBe(true);
    const expectedDiffBack = invertHomography(cropH)!;
    for (const pt of [
      { x: W * 0.35, y: H * 0.35 },
      { x: W * 0.65, y: H * 0.35 },
      { x: W * 0.65, y: H * 0.65 },
      { x: W * 0.35, y: H * 0.65 },
    ]) {
      const truth = applyHomography(expectedDiffBack, pt)!;
      const est = applyHomography(diffSizePair.backwardH, pt)!;
      expect(Math.hypot(est.x - truth.x, est.y - truth.y)).toBeLessThan(0.75);
    }

    // Chained alignment must reject cumulative warps that drift past sanity bounds rather than warping wildly.
    const stepShift = buildH(W, H, 0, 1.18, 0, 0);
    const cumulativeChain: RgbaImage[] = [bg];
    for (let k = 1; k < 5; k += 1) {
      cumulativeChain.push(warpRgbaHomography(cumulativeChain[k - 1]!, W, H, stepShift));
    }
    const chainedOut = alignPhotoStack(cumulativeChain, { referenceIndex: 0, chainAdjacent: true });
    // Link 4 compounds 1.18^4 = 1.94x (still within 2.5x), while a sharper zoom chain compounds out of bounds.
    expect(chainedOut.images).toHaveLength(5);
    const extremeStep = buildH(W, H, 0, 1.24, 0, 0);
    const extremeChain: RgbaImage[] = [bg];
    for (let k = 1; k < 6; k += 1) {
      extremeChain.push(warpRgbaHomography(extremeChain[k - 1]!, W, H, extremeStep));
    }
    const extremeOut = alignPhotoStack(extremeChain, { referenceIndex: 0, chainAdjacent: true });
    // 1.24^5 = 2.93x > 2.5x sanity limit: the outer frame must not be warped by an insane composed homography.
    expect(extremeOut.unalignedIndices.includes(5) || extremeOut.images[5] === extremeChain[5]).toBe(true);
  });

  it('aligns handheld exposure brackets and names and leaves out unrelated stray shots', () => {
    const W = 280;
    const H = 200;
    const base = makeTexturedScene(W, H, 51);
    const scaleEv = (src: RgbaImage, mult: number): RgbaImage => {
      const data = new Uint8ClampedArray(src.data.length);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(255, Math.round(src.data[i]! * mult));
        data[i + 1] = Math.min(255, Math.round(src.data[i + 1]! * mult));
        data[i + 2] = Math.min(255, Math.round(src.data[i + 2]! * mult));
        data[i + 3] = 255;
      }
      return { width: src.width, height: src.height, data };
    };
    const dark = warpRgbaHomography(scaleEv(base, 0.55), W, H, buildH(W, H, 0.6, 1, 5, -4));
    const normal = base;
    const bright = warpRgbaHomography(scaleEv(base, 1.55), W, H, buildH(W, H, -0.5, 1, -4, 5));
    const stray = makeTexturedScene(W, H, 777);

    // Stray shot appended at the end: excluded and named in the notice.
    const res = alignForPhotographicMerge('exposure-fusion', [dark, normal, bright, stray], {
      layerNames: ['Dark (-1 EV)', 'Normal', 'Bright (+1 EV)', 'Wrong Photo'],
    });
    expect(res.images).toHaveLength(3);
    expect(res.excludedIndices).toEqual([3]);
    expect(res.notice).toContain('Wrong Photo');

    // Stray shot with middle brightness (where naive middle-luma anchor picks the stray):
    // majority cluster rescue still aligns the real bracket and leaves out the stray.
    const midStray = makeTexturedScene(W, H, 991);
    const resMid = alignForPhotographicMerge('exposure-fusion', [dark, midStray, bright], {
      layerNames: ['Dark', 'Mid Stray', 'Bright'],
    });
    expect(resMid.images).toHaveLength(2);
    expect(resMid.excludedIndices).toEqual([1]);
    expect(resMid.notice).toContain('Mid Stray');

    // All-unrelated pair refuses cleanly with 1 kept image and plain refusal notice.
    const resUnrel = alignForPhotographicMerge('exposure-fusion', [normal, stray], {
      layerNames: ['Scene A', 'Scene B'],
    });
    expect(resUnrel.images).toHaveLength(1);
    expect(resUnrel.notice).toBe('These photos do not show the same scene, so nothing was merged.');
  });

  it('warps negative-tilt affine boundaries without out-of-bounds black holes and fails closed on sparse exposure pairs', () => {
    const W = 200;
    const H = 100;
    const solidData = new Uint8ClampedArray(W * H * 4);
    for (let p = 0; p < solidData.length; p += 4) {
      solidData[p] = 200;
      solidData[p + 1] = 150;
      solidData[p + 2] = 100;
      solidData[p + 3] = 255;
    }
    const solid: RgbaImage = { width: W, height: H, data: solidData };
    // Exact negative tilt `h3 = -0.01` hitting `v === maxV` (`y = 99, x = 2`) plus negative `h0`.
    const negTiltH: Homography = [1, 0, 0, -0.01, 1, 0.02, 0, 0, 1];
    const warped = warpRgbaFast(solid, W, H, negTiltH);
    const pEdge = (99 * W + 2) * 4;
    expect([warped.data[pEdge], warped.data[pEdge + 1], warped.data[pEdge + 2], warped.data[pEdge + 3]])
      .toEqual([200, 150, 100, 255]);

    const refWarped = warpRgbaHomography(solid, W, H, negTiltH);
    for (let i = 0; i < warped.data.length; i += 4) {
      if (refWarped.data[i + 3]! === 255) {
        expect(warped.data[i + 3]).toBe(255);
        expect(Math.abs(warped.data[i]! - refWarped.data[i]!)).toBeLessThanOrEqual(1);
      }
    }

    // Sparse / near-black pair has < 24 valid midtone samples and must fail closed (`false`).
    const black: RgbaImage = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : 0)) };
    expect(isExposureConsistentPair(black, black, [1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe(false);
  });

  describe('dark and bright shots held by hand', () => {
    const W = 720, H = 480, FAR = 600;
    const noise = (x: number, y: number) => {
      const v = Math.sin(Math.floor(x) * 127.1 + Math.floor(y) * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    /** Linear light of a bright sky over dark, textured hills and trunks; the middle shot clips the sky. */
    const sceneLight = (x: number, y: number): number => {
      const ridge = 60 * Math.sin(x / 90) + 25 * Math.sin(x / 23) + 20;
      const isTrunk = Math.abs(((x + 2000) % 170) - 85) < 9 + 4 * noise(x / 40, 3) && y > -150;
      if (y < ridge && !isTrunk) return 1.7 - (y / H) * 0.5;
      return 0.03 + 0.09 * noise(x / 9, y / 9) + 0.08 * noise(x / 31, y / 23);
    };
    /** The camera turned by these radians, `gain` times as bright; as a sensor sees it, white from 1 up. */
    const shoot = (yaw: number, pitch: number, roll: number, gain: number): RgbaImage => {
      const data = new Uint8ClampedArray(W * H * 4);
      const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (let py = 0; py < H; py += 1) for (let px = 0; px < W; px += 1) {
        let sum = 0;
        for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
          const dx = (px + ox - W / 2) / FAR, dy = (py + oy - H / 2) / FAR;
          const rx = cr * dx - sr * dy, ry = sr * dx + cr * dy;
          const ty = cp * ry - sp, tz = sp * ry + cp;
          const depth = -sy * rx + cy * tz;
          sum += Math.min(1, gain * sceneLight((FAR * (cy * rx + sy * tz)) / depth, (FAR * ty) / depth));
        }
        const light = sum / 4, p = (py * W + px) * 4;
        const byte = 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
        data[p] = byte; data[p + 1] = byte; data[p + 2] = byte; data[p + 3] = 255;
      }
      return { width: W, height: H, data };
    };
    const middle = shoot(0, 0, 0, 1);

    it('leaves no bright rim at dark edges and no pale strip at the border', () => {
      const merge = (shots: readonly RgbaImage[]) => fuseExposures(alignForPhotographicMerge('exposure-fusion', shots).images);
      const still = merge([shoot(0, 0, 0, 0.35), middle, shoot(0, 0, 0, 4)]).data;
      const shaken = merge([shoot(0.02, 0.012, 0.012, 0.35), middle, shoot(-0.018, 0.014, -0.012, 4)]).data;
      let rim = 0;
      for (let y = 2; y < H - 2; y += 1) for (let x = 2; x < W - 2; x += 1) {
        let brightest = 0;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
          brightest = Math.max(brightest, still[((y + dy) * W + x + dx) * 4]!);
        }
        if (shaken[(y * W + x) * 4]! > brightest + 6) rim += 1;
      }
      expect(rim).toBeLessThanOrEqual(5);
    });

    it('leaves out and names a shot that moved too far to line up', () => {
      const res = alignForPhotographicMerge('exposure-fusion', [shoot(0.01, 0, 0, 0.35), middle, shoot(-0.13, 0, 0, 1.8)], {
        layerNames: ['Dark', 'Middle', 'Moved'],
      });
      expect(res.excludedIndices).toEqual([2]);
      expect(res.notice).toContain('Moved');
    });
  });
});
