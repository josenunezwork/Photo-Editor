/**
 * "Keep to the edge" session for Dodge, Burn, Sponge, Tint (Color blend brush), Layer Mask, and Quick Mask.
 *
 * Operates in document coordinates using GPU-downsampled composite readback at pointer-down (so 24 MP strokes
 * never stall during drag, and rotated/flipped/quad layers and blank tint layers align cleanly), supports
 * multi-seed symmetry strokes, and refines boundary tiles at full size with zero inward erosion before commit.
 */
import type { Compositor } from '@/engine/Compositor';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { StrokeDirtyRect } from '@/tools/paint/brush';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { computeEdgeKeepMask, refineEdgeKeepTile, type SeedStats } from './steadyEdgeKeepMath';

export { computeEdgeKeepMask, refineEdgeKeepTile, type SeedStats } from './steadyEdgeKeepMath';

const WORKING_MAX_PIXELS = 56_000;
const FULL_REFINE_TILE = 512;
const FULL_REFINE_MAX_SINGLE = 1_048_576;

interface MaskPatch {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly width: number;
  readonly height: number;
  readonly alpha: Float32Array;
}

export interface SteadyEdgeKeepSession {
  readonly alphaAt: (x: number, y: number) => number;
  readonly ensureCovered: (rect: StrokeDirtyRect | null) => void;
  /** True when the stroke straddled an edge at zoomed-out scale and needs pre-stroke backup restore before `refineFullSize`. */
  readonly needsFullSizeRefine: (dirtyRect: StrokeDirtyRect | null) => boolean;
  readonly refineFullSize: (dirtyRect: StrokeDirtyRect | null) => boolean;
  readonly dispose: () => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function samplePatchBilinear(patch: MaskPatch, x: number, y: number): number {
  const { rect, width, height, alpha } = patch;
  const fx = ((x + 0.5 - rect.x) / rect.w) * width - 0.5;
  const fy = ((y + 0.5 - rect.y) / rect.h) * height - 0.5;
  if (fx < -0.5 || fy < -0.5 || fx > width - 0.5 || fy > height - 0.5) return 0;
  const x0 = clamp(Math.floor(fx), 0, width - 1);
  const y0 = clamp(Math.floor(fy), 0, height - 1);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = clamp(fx - x0, 0, 1);
  const ty = clamp(fy - y0, 0, 1);
  const a = alpha[y0 * width + x0]!;
  const b = alpha[y0 * width + x1]!;
  const c = alpha[y1 * width + x0]!;
  const d = alpha[y1 * width + x1]!;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Maps a target-space dirty rect into document coordinates using all 4 corners (handles rotation, flip, and quad). */
function targetRectToDocRect(
  rect: StrokeDirtyRect,
  toDoc: ((x: number, y: number, out: { x: number; y: number }) => boolean) | null,
  docWidth: number,
  docHeight: number,
): StrokeDirtyRect | null {
  if (!toDoc) {
    const x0 = clamp(Math.floor(rect.x), 0, docWidth);
    const y0 = clamp(Math.floor(rect.y), 0, docHeight);
    const x1 = clamp(Math.ceil(rect.x + rect.w), x0, docWidth);
    const y1 = clamp(Math.ceil(rect.y + rect.h), y0, docHeight);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  const p = { x: 0, y: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [cx, cy] of [
    [rect.x, rect.y],
    [rect.x + rect.w, rect.y],
    [rect.x, rect.y + rect.h],
    [rect.x + rect.w, rect.y + rect.h],
  ] as const) {
    toDoc(cx, cy, p);
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const x0 = clamp(Math.floor(minX), 0, docWidth);
  const y0 = clamp(Math.floor(minY), 0, docHeight);
  const x1 = clamp(Math.ceil(maxX), x0, docWidth);
  const y1 = clamp(Math.ceil(maxY), y0, docHeight);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function createSingleSeedSession(params: {
  readonly compositor: Compositor;
  readonly document: EditorDocument;
  readonly canReadCompositeLive: boolean;
  readonly seedDoc: { readonly x: number; readonly y: number };
  readonly brushSize: number;
  readonly zoom: number;
}): {
  readonly alphaAtDoc: (docX: number, docY: number) => number;
  readonly ensureDocCovered: (docRect: StrokeDirtyRect | null) => void;
  readonly needsDocRefine: (docRect: StrokeDirtyRect | null) => boolean;
  readonly refineDocFullSize: (docRect: StrokeDirtyRect | null) => boolean;
  readonly dispose: () => void;
} | null {
  const { compositor, document, canReadCompositeLive, seedDoc, brushSize, zoom } = params;
  const docW = document.width;
  const docH = document.height;
  const seedX = clamp(seedDoc.x, 0, docW - 1);
  const seedY = clamp(seedDoc.y, 0, docH - 1);
  const viewScale = Math.max(1, 1 / Math.max(0.05, zoom));
  // When zoomed out (e.g. 24 MP at fit zoom), capture a generous viewport-sized GPU-downsampled patch ONCE
  // at pointer-down (before the first dab mutates the layer) so drags never stall or read painted pixels.
  const initialPad = viewScale > 1.35
    ? Math.max(Math.round(brushSize * 3), Math.round(540 * viewScale))
    : Math.max(Math.round(brushSize * 2.5), Math.round(220 * viewScale));

  let coarsePatch: MaskPatch | null = null;
  let fullPatch: MaskPatch | null = null;
  let seedStats: SeedStats | null = null;

  const buildCoarse = (want: { x: number; y: number; w: number; h: number }) => {
    const x0 = clamp(Math.min(want.x, Math.floor(seedX - initialPad)), 0, docW - 1);
    const y0 = clamp(Math.min(want.y, Math.floor(seedY - initialPad)), 0, docH - 1);
    const x1 = clamp(Math.max(want.x + want.w, Math.ceil(seedX + initialPad)), x0 + 1, docW);
    const y1 = clamp(Math.max(want.y + want.h, Math.ceil(seedY + initialPad)), y0 + 1, docH);
    const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const maxPixels = Math.min(WORKING_MAX_PIXELS, Math.max(16_384, Math.ceil((rect.w / viewScale) * (rect.h / viewScale))));
    const read = compositor.captureCompositeRectSample(document, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, maxPixels);
    if (!read) return;
    const localSeedX = ((seedX - rect.x) / rect.w) * read.width;
    const localSeedY = ((seedY - rect.y) / rect.h) * read.height;
    const scaleX = rect.w / read.width;
    const { alpha, stats } = computeEdgeKeepMask(
      { width: read.width, height: read.height, data: read.data },
      { x: localSeedX, y: localSeedY },
      { seedRadius: clamp(brushSize / (scaleX * 5), 2, 6), blurRadius: scaleX > 1.25 ? 2 : 1, blurPasses: 1 },
    );
    seedStats = stats;
    coarsePatch = { rect, width: read.width, height: read.height, alpha };
  };

  buildCoarse({
    x: Math.floor(seedX - initialPad),
    y: Math.floor(seedY - initialPad),
    w: initialPad * 2,
    h: initialPad * 2,
  });
  if (!coarsePatch) return null;

  const ensureDocCovered = (dirty: StrokeDirtyRect | null) => {
    if (!dirty || !coarsePatch) return;
    const margin = Math.max(24, Math.round(brushSize * 0.75));
    const r = coarsePatch.rect;
    const needX0 = clamp(dirty.x - margin, 0, docW);
    const needY0 = clamp(dirty.y - margin, 0, docH);
    const needX1 = clamp(dirty.x + dirty.w + margin, 0, docW);
    const needY1 = clamp(dirty.y + dirty.h + margin, 0, docH);
    if (needX0 >= r.x && needY0 >= r.y && needX1 <= r.x + r.w && needY1 <= r.y + r.h) return;
    if (!canReadCompositeLive) return;
    const grow = Math.max(Math.round(brushSize * 2), Math.round(Math.max(needX1 - needX0, needY1 - needY0) * 0.35));
    buildCoarse({
      x: Math.min(r.x, needX0 - grow),
      y: Math.min(r.y, needY0 - grow),
      w: Math.max(r.x + r.w, needX1 + grow) - Math.min(r.x, needX0 - grow),
      h: Math.max(r.y + r.h, needY1 + grow) - Math.min(r.y, needY0 - grow),
    });
  };

  const alphaAtDoc = (docX: number, docY: number): number => {
    if (fullPatch) {
      const r = fullPatch.rect;
      const ix = Math.floor(docX);
      const iy = Math.floor(docY);
      if (ix >= r.x && ix < r.x + r.w && iy >= r.y && iy < r.y + r.h) {
        return fullPatch.alpha[(iy - r.y) * fullPatch.width + (ix - r.x)] ?? 0;
      }
    }
    return coarsePatch ? samplePatchBilinear(coarsePatch, docX, docY) : 1;
  };

  const straddlesEdge = (dirtyRect: StrokeDirtyRect): boolean => {
    if (!coarsePatch) return false;
    const coarseScale = Math.max(coarsePatch.rect.w / coarsePatch.width, coarsePatch.rect.h / coarsePatch.height);
    const step = Math.max(1, Math.floor(coarseScale));
    let sawIn = false;
    let sawOut = false;
    for (let y = dirtyRect.y; y < dirtyRect.y + dirtyRect.h && !(sawIn && sawOut); y += step) {
      for (let x = dirtyRect.x; x < dirtyRect.x + dirtyRect.w; x += step) {
        const a = samplePatchBilinear(coarsePatch, x, y);
        if (a >= 0.85) sawIn = true;
        else if (a <= 0.15) sawOut = true;
        if (sawIn && sawOut) return true;
      }
    }
    return false;
  };

  const needsDocRefine = (dirtyRect: StrokeDirtyRect | null): boolean => {
    if (!dirtyRect || !coarsePatch || !seedStats) return false;
    const r = coarsePatch.rect;
    const outsideCoarse = dirtyRect.x < r.x || dirtyRect.y < r.y || dirtyRect.x + dirtyRect.w > r.x + r.w || dirtyRect.y + dirtyRect.h > r.y + r.h;
    if (outsideCoarse) return true;
    const coarseScale = Math.max(r.w / coarsePatch.width, r.h / coarsePatch.height);
    return coarseScale > 1.25 && straddlesEdge(dirtyRect);
  };

  /**
   * Caller guarantees pre-stroke pixels are resident in the compositor (masks/Quick Mask are always unmodified;
   * direct raster layers restore their pre-stroke backup immediately before calling `refineDocFullSize`).
   */
  const refineDocFullSize = (dirtyRect: StrokeDirtyRect | null): boolean => {
    if (!dirtyRect || !coarsePatch || !seedStats) return false;
    const r = coarsePatch.rect;
    const outsideCoarse = dirtyRect.x < r.x || dirtyRect.y < r.y || dirtyRect.x + dirtyRect.w > r.x + r.w || dirtyRect.y + dirtyRect.h > r.y + r.h;
    if (outsideCoarse) {
      buildCoarse({
        x: Math.min(r.x, dirtyRect.x - Math.round(brushSize)),
        y: Math.min(r.y, dirtyRect.y - Math.round(brushSize)),
        w: Math.max(r.x + r.w, dirtyRect.x + dirtyRect.w + Math.round(brushSize)) - Math.min(r.x, dirtyRect.x - Math.round(brushSize)),
        h: Math.max(r.y + r.h, dirtyRect.y + dirtyRect.h + Math.round(brushSize)) - Math.min(r.y, dirtyRect.y - Math.round(brushSize)),
      });
    }
    if (!coarsePatch || !seedStats) return false;
    const coarseScale = Math.max(coarsePatch.rect.w / coarsePatch.width, coarsePatch.rect.h / coarsePatch.height);
    if (coarseScale <= 1.25) return outsideCoarse;
    if (!straddlesEdge(dirtyRect)) return outsideCoarse;

    const bandMargin = Math.ceil(coarseScale * 3) + 8;
    const rx0 = clamp(dirtyRect.x - bandMargin, 0, docW);
    const ry0 = clamp(dirtyRect.y - bandMargin, 0, docH);
    const rx1 = clamp(dirtyRect.x + dirtyRect.w + bandMargin, rx0 + 1, docW);
    const ry1 = clamp(dirtyRect.y + dirtyRect.h + bandMargin, ry0 + 1, docH);
    const fullRect = { x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 };
    const bandPx = Math.ceil(coarseScale * 2.5) + 4;
    const step = Math.max(1, Math.floor(coarseScale));

    const runTile = (tileRect: { x: number; y: number; w: number; h: number }): Float32Array | null => {
      const read = compositor.readCompositeRegionPixelsSrgb(document, tileRect);
      if (!read) return null;
      const w = read.width;
      const h = read.height;
      const coarseVals = new Float32Array(w * h);
      for (let y = 0; y < h; y += 1) {
        const row = y * w;
        for (let x = 0; x < w; x += 1) {
          coarseVals[row + x] = samplePatchBilinear(coarsePatch!, tileRect.x + x, tileRect.y + y);
        }
      }
      return refineEdgeKeepTile({
        photo: { width: w, height: h, data: read.data },
        coarseVals,
        seedStats: seedStats!,
        bandPx,
        fallbackSeeds: [{ x: seedX - tileRect.x, y: seedY - tileRect.y }],
      });
    };

    if (fullRect.w * fullRect.h <= FULL_REFINE_MAX_SINGLE) {
      const alpha = runTile(fullRect);
      if (!alpha) return outsideCoarse;
      fullPatch = { rect: fullRect, width: fullRect.w, height: fullRect.h, alpha };
      return true;
    }

    const out = new Float32Array(fullRect.w * fullRect.h);
    for (let ty = 0; ty < fullRect.h; ty += FULL_REFINE_TILE) {
      const th = Math.min(FULL_REFINE_TILE, fullRect.h - ty);
      for (let tx = 0; tx < fullRect.w; tx += FULL_REFINE_TILE) {
        const tw = Math.min(FULL_REFINE_TILE, fullRect.w - tx);
        let tileIn = false;
        let tileOut = false;
        for (let y = 0; y < th && !(tileIn && tileOut); y += step) {
          for (let x = 0; x < tw; x += step) {
            const a = samplePatchBilinear(coarsePatch, fullRect.x + tx + x, fullRect.y + ty + y);
            if (a >= 0.85) tileIn = true;
            else if (a <= 0.15) tileOut = true;
          }
        }
        if (tileIn && tileOut) {
          const padT = Math.ceil(coarseScale * 2) + 4;
          const bx0 = clamp(fullRect.x + tx - padT, 0, docW);
          const by0 = clamp(fullRect.y + ty - padT, 0, docH);
          const bx1 = clamp(fullRect.x + tx + tw + padT, bx0 + 1, docW);
          const by1 = clamp(fullRect.y + ty + th + padT, by0 + 1, docH);
          const tileAlpha = runTile({ x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 });
          const bw = bx1 - bx0;
          if (tileAlpha) {
            for (let y = 0; y < th; y += 1) {
              const sy = fullRect.y + ty + y - by0;
              const sx = fullRect.x + tx - bx0;
              out.set(tileAlpha.subarray(sy * bw + sx, sy * bw + sx + tw), (ty + y) * fullRect.w + tx);
            }
            continue;
          }
        }
        const fillVal = tileIn ? 1 : 0;
        for (let y = 0; y < th; y += 1) {
          out.fill(fillVal, (ty + y) * fullRect.w + tx, (ty + y) * fullRect.w + tx + tw);
        }
      }
    }
    fullPatch = { rect: fullRect, width: fullRect.w, height: fullRect.h, alpha: out };
    return true;
  };

  return {
    alphaAtDoc,
    ensureDocCovered,
    needsDocRefine,
    refineDocFullSize,
    dispose: () => {
      coarsePatch = null;
      fullPatch = null;
    },
  };
}

export function createSteadyEdgeKeepSession(params: {
  readonly compositor: Compositor;
  readonly document: EditorDocument;
  readonly target: { readonly kind: 'layer' | 'mask'; readonly layer: Layer; readonly width: number; readonly height: number } | null;
  readonly startDocPoints: readonly { readonly x: number; readonly y: number }[];
  readonly brushSize: number;
  readonly zoom: number;
}): SteadyEdgeKeepSession | null {
  const { compositor, document, target, startDocPoints, brushSize, zoom } = params;
  if (compositor.isContextLost() || startDocPoints.length === 0) return null;

  // Masks & Quick Mask never alter underlying photo colors, so composite reads stay untouched mid-stroke.
  // Direct raster layers read the untouched composite once at pointer-down and again only after backup restore.
  const canReadCompositeLive = target === null || target.kind === 'mask';
  const sessions = startDocPoints
    .map((seedDoc) => createSingleSeedSession({ compositor, document, canReadCompositeLive, seedDoc, brushSize, zoom }))
    .filter((s): s is NonNullable<typeof s> => s !== null);
  if (sessions.length === 0) return null;

  const toDoc = target ? prepareSourceToDocumentPoint(target.layer) : null;
  const pt = { x: 0, y: 0 };

  const alphaAt = (x: number, y: number): number => {
    let dx = x;
    let dy = y;
    if (toDoc) {
      toDoc(x, y, pt);
      dx = pt.x;
      dy = pt.y;
    }
    if (sessions.length === 1) return sessions[0]!.alphaAtDoc(dx, dy);
    let best = 0;
    for (let i = 0; i < sessions.length; i += 1) {
      const v = sessions[i]!.alphaAtDoc(dx, dy);
      if (v > best) best = v;
      if (best >= 1) return 1;
    }
    return best;
  };

  const toDocDirty = (rect: StrokeDirtyRect | null) =>
    rect ? targetRectToDocRect(rect, toDoc, document.width, document.height) : null;

  return {
    alphaAt,
    ensureCovered: (rect) => {
      const dr = toDocDirty(rect);
      if (!dr) return;
      for (const s of sessions) s.ensureDocCovered(dr);
    },
    needsFullSizeRefine: (dirtyRect) => {
      const dr = toDocDirty(dirtyRect);
      if (!dr) return false;
      return sessions.some((s) => s.needsDocRefine(dr));
    },
    refineFullSize: (dirtyRect) => {
      const dr = toDocDirty(dirtyRect);
      if (!dr) return false;
      let changed = false;
      for (const s of sessions) {
        if (s.refineDocFullSize(dr)) changed = true;
      }
      return changed;
    },
    dispose: () => {
      for (const s of sessions) s.dispose();
    },
  };
}
