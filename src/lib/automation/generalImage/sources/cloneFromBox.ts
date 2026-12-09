import { inpaintDetailed } from '@/lib/patchMatch';
import { dilate } from '@/lib/marketplace/morphology';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import type { NormRect, PixelRect, Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * Fill a mark from a named region of the same photo. Local fills sample the ring around a mark; when that ring is
 * polluted (an adjacent object, a box edge, a shadow) and clean matching surface sits elsewhere, the planner names
 * that surface as a `0..10000` box and this core heals from it alone.
 *
 * Pure: no schema, no flow wiring. A refusal writes nothing.
 */
export const CLONE_FROM_BOX = Object.freeze({
  /** The written mask grows by this much before it is subtracted from the source box. */
  targetDilatePx: 3,
  /** Clean source pixels required: at least this many, and at least `minCleanSourceTargetMultiple` x the mark. */
  minCleanSourcePx: 256,
  minCleanSourceTargetMultiple: 2,
  /** A box more than this share protected (product, label, person, other marks, transparency) names the wrong region. */
  maxProtectedShare: 0.5,
  /** Clean boundary ring the `patch` mode matches against, and the Poisson collar beyond the patch radius. */
  ringPx: 4,
  /** Marks at most this wide use a 5 px PatchMatch patch, larger ones 7 px. */
  smallTargetPx: 16,
  iterations: 6,
  minSourcePatches: 32,
  /** Bigger boxes are refused rather than searched; native replays scale the box down first. */
  maxSourceAreaPx: 4_000_000,
  /** Candidate-window x ring-pixel work above which the `patch` search strides before refining. */
  maxPatchWork: 20_000_000,
});

const NORM = 10_000;

export type CloneFromBoxMode = 'texture' | 'patch';

export type CloneFromBoxRefusal =
  | 'invalid-input'
  | 'empty-target'
  | 'source-box-empty'
  | 'source-box-too-large'
  | 'source-box-protected'
  | 'too-few-clean-source'
  | 'too-few-source-patches'
  | 'no-clean-window';

export interface CloneFromBoxOptions {
  readonly mode: CloneFromBoxMode;
  /** Frame-sized; non-zero pixels (protected parts, people, other marks) never enter the source. */
  readonly excludedFrame?: Uint8Array;
  readonly seed?: number;
  /** `patch` replay: use this normalized target-to-source offset instead of searching (refused if it is not clean). */
  readonly offset?: CloneFromBoxOffset;
}

/** Target-to-source translation on the `0..10000` full-frame grid (x per frame width, y per frame height). */
export interface CloneFromBoxOffset {
  readonly dx: number;
  readonly dy: number;
}

/** Everything a native-grid replay needs to repeat the preview fill. */
export interface CloneFromBoxReplay {
  readonly fromBox: NormRect;
  readonly mode: CloneFromBoxMode;
  readonly seed: number;
  readonly patchSize: number;
  readonly iterations: number;
  readonly targetDilatePx: number;
  readonly ringPx: number;
  /** `patch` only: the chosen window, so the replay copies it instead of searching again. */
  readonly offset?: CloneFromBoxOffset;
}

export interface CloneFromBoxTelemetry {
  readonly mode: CloneFromBoxMode;
  readonly targetPx: number;
  /** Source box area in frame pixels, its protected pixels, and what is left after the dilated mark is removed. */
  readonly sourcePx: number;
  readonly excludedSourcePx: number;
  readonly validSourcePx: number;
  readonly minCleanSourcePx: number;
  /** Mean absolute RGB step across the healed boundary, and the same step between neighbours inside clean source. */
  readonly seamStep: number;
  readonly sourceStep: number;
  /** Fill high-frequency energy over clean-source high-frequency energy (1 keeps the grain, near 0 is smoothing). */
  readonly textureRatio: number;
  /** Whether the screened Poisson seam correction changed the draft. */
  readonly blended: boolean;
}

export type CloneFromBoxResult =
  | Readonly<{ ok: true; crop: RgbCrop; telemetry: CloneFromBoxTelemetry; replay: CloneFromBoxReplay }>
  | Readonly<{ ok: false; reason: CloneFromBoxRefusal; detail: string }>;

const refuse = (reason: CloneFromBoxRefusal, detail: string): CloneFromBoxResult =>
  Object.freeze({ ok: false, reason, detail });

/** Converts a `0..10000` box to frame pixels, rounding outward and clamping to the frame. */
export function cloneSourceRect(box: NormRect, width: number, height: number): PixelRect | null {
  if (![box.left, box.top, box.right, box.bottom].every(Number.isFinite)) return null;
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const x0 = clamp(Math.floor(box.left * width / NORM), width), x1 = clamp(Math.ceil(box.right * width / NORM), width);
  const y0 = clamp(Math.floor(box.top * height / NORM), height), y1 = clamp(Math.ceil(box.bottom * height / NORM), height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/**
 * Heals the written pixels of `alpha` (ROI-sized, positioned at `roi` in `frame`) from clean pixels of `fromBox`.
 * `texture` runs PatchMatch whose only sources are the clean box pixels; `patch` copies the box sub-window that best
 * matches the mark's clean boundary ring. Both then correct the seam with the screened Poisson solve unless the mark
 * touches a protected pixel. Only mask pixels change; every other crop byte equals the frame.
 */
export function cloneFromBox(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, fromBox: NormRect, options: CloneFromBoxOptions,
): CloneFromBoxResult {
  const { width: W, height: H, data } = frame;
  const C = CLONE_FROM_BOX;
  if (data.length !== W * H * 4 || alpha.length !== roi.width * roi.height || roi.width < 1 || roi.height < 1
    || roi.x < 0 || roi.y < 0 || roi.x + roi.width > W || roi.y + roi.height > H
    || (options.excludedFrame && options.excludedFrame.length !== W * H)
    || (options.mode !== 'texture' && options.mode !== 'patch')) {
    return refuse('invalid-input', 'Frame, ROI, mask or exclusion sizes disagree.');
  }
  let hx0 = roi.width, hy0 = roi.height, hx1 = -1, hy1 = -1, targetPx = 0;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      if (!alpha[y * roi.width + x]) continue;
      targetPx++;
      hx0 = Math.min(hx0, x); hy0 = Math.min(hy0, y); hx1 = Math.max(hx1, x); hy1 = Math.max(hy1, y);
    }
  }
  if (!targetPx) return refuse('empty-target', 'The mask writes no pixels.');
  const hole: PixelRect = { x: roi.x + hx0, y: roi.y + hy0, width: hx1 - hx0 + 1, height: hy1 - hy0 + 1 };
  const source = cloneSourceRect(fromBox, W, H);
  if (!source) return refuse('source-box-empty', 'The source box covers no frame pixels.');
  const sourcePx = source.width * source.height;
  if (sourcePx > C.maxSourceAreaPx) return refuse('source-box-too-large', `The source box has ${sourcePx} px.`);

  const inHole = (fx: number, fy: number) => {
    const x = fx - roi.x, y = fy - roi.y;
    return x >= 0 && y >= 0 && x < roi.width && y < roi.height && alpha[y * roi.width + x]! > 0;
  };
  const protectedAt = (f: number) => Boolean(options.excludedFrame?.[f]) || data[f * 4 + 3]! < 240;
  // The dilated mark, on the ROI grown by the dilation radius.
  const r = C.targetDilatePx, dw = roi.width + 2 * r, dh = roi.height + 2 * r;
  const seeds = new Uint8Array(dw * dh);
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) if (alpha[y * roi.width + x]) seeds[(y + r) * dw + x + r] = 1;
  }
  const grown = dilate(seeds, dw, dh, r);
  const inGrown = (fx: number, fy: number) => {
    const x = fx - roi.x + r, y = fy - roi.y + r;
    return x >= 0 && y >= 0 && x < dw && y < dh && grown[y * dw + x]! > 0;
  };

  const clean = new Uint8Array(sourcePx);
  let excludedSourcePx = 0, validSourcePx = 0;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const fx = source.x + x, fy = source.y + y, f = fy * W + fx;
      if (protectedAt(f)) { excludedSourcePx++; continue; }
      if (inGrown(fx, fy)) continue;
      clean[y * source.width + x] = 1;
      validSourcePx++;
    }
  }
  if (excludedSourcePx > C.maxProtectedShare * sourcePx) {
    return refuse('source-box-protected', `${excludedSourcePx} of ${sourcePx} source px are protected.`);
  }
  const minCleanSourcePx = Math.max(C.minCleanSourcePx, C.minCleanSourceTargetMultiple * targetPx);
  if (validSourcePx < minCleanSourcePx) {
    return refuse('too-few-clean-source', `${validSourcePx} clean source px; ${minCleanSourcePx} required.`);
  }
  const isClean = (fx: number, fy: number) => {
    const x = fx - source.x, y = fy - source.y;
    return x >= 0 && y >= 0 && x < source.width && y < source.height && clean[y * source.width + x]! > 0;
  };

  const patchSize = Math.max(hole.width, hole.height) <= C.smallTargetPx ? 5 : 7;
  const seed = options.seed ?? 1;
  // The working window: the mark plus a collar wide enough for whole patches and the seam solve.
  const pad = patchSize + C.ringPx;
  const wx0 = Math.max(0, hole.x - pad), wy0 = Math.max(0, hole.y - pad);
  const win: PixelRect = {
    x: wx0, y: wy0,
    width: Math.min(W, hole.x + hole.width + pad) - wx0, height: Math.min(H, hole.y + hole.height + pad) - wy0,
  };
  const draft = new Uint8Array(win.width * win.height * 4);
  const holeMask = new Uint8Array(win.width * win.height);
  for (let y = 0; y < win.height; y++) {
    const s = ((win.y + y) * W + win.x) * 4;
    draft.set(data.subarray(s, s + win.width * 4), y * win.width * 4);
    for (let x = 0; x < win.width; x++) if (inHole(win.x + x, win.y + y)) holeMask[y * win.width + x] = 1;
  }

  let offset: CloneFromBoxOffset | undefined;
  if (options.mode === 'texture') {
    const gap = patchSize;
    const cw = win.width + gap + source.width, ch = Math.max(win.height, source.height);
    const canvas = new Uint8ClampedArray(cw * ch * 4);
    const canvasHole = new Uint8Array(cw * ch);
    const exclude = new Uint8Array(cw * ch).fill(1);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        let fx: number, fy: number;
        if (x < win.width + gap) {
          fx = win.x + Math.min(x, win.width - 1);
          fy = win.y + Math.min(y, win.height - 1);
          if (x < win.width && y < win.height && holeMask[y * win.width + x]) canvasHole[i] = 1;
        } else {
          fx = source.x + x - win.width - gap;
          fy = source.y + Math.min(y, source.height - 1);
          if (y < source.height && isClean(fx, fy)) exclude[i] = 0;
        }
        const f = (fy * W + fx) * 4;
        canvas[i * 4] = data[f]!; canvas[i * 4 + 1] = data[f + 1]!; canvas[i * 4 + 2] = data[f + 2]!; canvas[i * 4 + 3] = 255;
      }
    }
    const { image, validSources } = inpaintDetailed({ width: cw, height: ch, data: canvas }, canvasHole, {
      patchSize, iterations: C.iterations, seed, excludeSourceMask: exclude,
    });
    if (validSources < C.minSourcePatches) {
      return refuse('too-few-source-patches', `${validSources} whole clean ${patchSize} px patches; ${C.minSourcePatches} required.`);
    }
    for (let y = 0; y < win.height; y++) {
      for (let x = 0; x < win.width; x++) {
        if (!holeMask[y * win.width + x]) continue;
        const o = (y * win.width + x) * 4, s = (y * cw + x) * 4;
        draft[o] = image.data[s]!; draft[o + 1] = image.data[s + 1]!; draft[o + 2] = image.data[s + 2]!; draft[o + 3] = 255;
      }
    }
  } else {
    const chosen = options.offset
      ? replayOffset(options.offset, W, H)
      : searchPatch(frame, hole, source, clean, inHole, protectedAt, C.ringPx);
    if (!chosen) return refuse('no-clean-window', 'No clean source window covers the mark and its ring.');
    for (let y = 0; y < win.height; y++) {
      for (let x = 0; x < win.width; x++) {
        if (!holeMask[y * win.width + x]) continue;
        const sx = win.x + x + chosen.ox, sy = win.y + y + chosen.oy;
        if (!isClean(sx, sy)) return refuse('no-clean-window', 'The replayed window reaches unclean source pixels.');
        const o = (y * win.width + x) * 4, s = (sy * W + sx) * 4;
        draft[o] = data[s]!; draft[o + 1] = data[s + 1]!; draft[o + 2] = data[s + 2]!; draft[o + 3] = 255;
      }
    }
    offset = Object.freeze({ dx: chosen.ox * NORM / W, dy: chosen.oy * NORM / H });
  }

  // A seam against a protected or transparent neighbour would pull that colour into the mark.
  let guarded = false;
  for (let i = 0; i < holeMask.length && !guarded; i++) {
    if (!holeMask[i]) continue;
    const x = i % win.width, y = (i / win.width) | 0;
    for (let dy = -1; dy <= 1 && !guarded; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= win.width || ny >= win.height || holeMask[ny * win.width + nx]) continue;
        if (protectedAt((win.y + ny) * W + win.x + nx)) { guarded = true; break; }
      }
    }
  }
  let healed = draft;
  let blended = false;
  if (!guarded) try {
    const seam = screenedPoissonBlend({ width: win.width, height: win.height, data: draft }, holeMask.map(v => v ? 255 : 0));
    if (seam.raster.data !== draft) { healed = Uint8Array.from(seam.raster.data); blended = true; }
  } catch {
    // A seam the solver cannot measure keeps the unblended draft.
  }

  const out = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const s = ((roi.y + y) * W + roi.x) * 4;
    out.set(data.subarray(s, s + roi.width * 4), y * roi.width * 4);
  }
  for (let i = 0; i < holeMask.length; i++) {
    if (!holeMask[i]) continue;
    const x = win.x + i % win.width - roi.x, y = win.y + ((i / win.width) | 0) - roi.y;
    const o = (y * roi.width + x) * 4;
    out[o] = healed[i * 4]!; out[o + 1] = healed[i * 4 + 1]!; out[o + 2] = healed[i * 4 + 2]!; out[o + 3] = 255;
  }

  const telemetry: CloneFromBoxTelemetry = Object.freeze({
    mode: options.mode, targetPx, sourcePx, excludedSourcePx, validSourcePx, minCleanSourcePx,
    seamStep: round2(seamStep(healed, holeMask, win, protectedAt, W)),
    sourceStep: round2(cleanStep(data, source, clean, W)),
    textureRatio: round2(ratio(laplacian(healed, win.width, holeMask), laplacian(sourcePixels(data, source, W), source.width, clean))),
    blended,
  });
  const replay: CloneFromBoxReplay = Object.freeze({
    fromBox: Object.freeze({ ...fromBox }), mode: options.mode, seed, patchSize, iterations: C.iterations,
    targetDilatePx: C.targetDilatePx, ringPx: C.ringPx, ...(offset ? { offset } : {}),
  });
  return Object.freeze({
    ok: true,
    crop: Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: out }),
    telemetry, replay,
  });
}

function replayOffset(offset: CloneFromBoxOffset, W: number, H: number): { ox: number; oy: number } | null {
  if (!Number.isFinite(offset.dx) || !Number.isFinite(offset.dy)) return null;
  return { ox: Math.round(offset.dx * W / NORM), oy: Math.round(offset.dy * H / NORM) };
}

/**
 * The translation whose source window (the mark's box plus its ring) is wholly clean and whose ring pixels best match
 * the mark's clean ring (sum of squared RGB differences). Ties keep the first in scan order, so the pick is
 * deterministic.
 */
function searchPatch(
  frame: Raster, hole: PixelRect, source: PixelRect, clean: Uint8Array,
  inHole: (fx: number, fy: number) => boolean, protectedAt: (f: number) => boolean, ringPx: number,
): { ox: number; oy: number } | null {
  const { width: W, height: H, data } = frame;
  const box = {
    x0: hole.x - ringPx, y0: hole.y - ringPx, x1: hole.x + hole.width + ringPx, y1: hole.y + hole.height + ringPx,
  };
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
  if (bw > source.width || bh > source.height) return null;
  // The mark's clean ring: within `ringPx` (Chebyshev) of a mark pixel, unmarked, unprotected, inside the frame.
  const ring: number[] = [];
  for (let fy = Math.max(0, box.y0); fy < Math.min(H, box.y1); fy++) {
    for (let fx = Math.max(0, box.x0); fx < Math.min(W, box.x1); fx++) {
      if (inHole(fx, fy) || protectedAt(fy * W + fx)) continue;
      let near = false;
      for (let dy = -ringPx; dy <= ringPx && !near; dy++) {
        for (let dx = -ringPx; dx <= ringPx; dx++) if (inHole(fx + dx, fy + dy)) { near = true; break; }
      }
      if (near) ring.push(fx, fy);
    }
  }
  // Whole-window cleanliness in O(1) per candidate.
  const iw = source.width + 1;
  const integ = new Int32Array(iw * (source.height + 1));
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      integ[(y + 1) * iw + x + 1] = (clean[y * source.width + x] ? 0 : 1)
        + integ[y * iw + x + 1]! + integ[(y + 1) * iw + x]! - integ[y * iw + x]!;
    }
  }
  const dirty = (sx: number, sy: number) => integ[(sy + bh) * iw + sx + bw]! - integ[sy * iw + sx + bw]!
    - integ[(sy + bh) * iw + sx]! + integ[sy * iw + sx]!;
  const nx = source.width - bw + 1, ny = source.height - bh + 1;
  const stride = Math.max(1, Math.ceil(Math.sqrt(nx * ny * (ring.length / 2) / CLONE_FROM_BOX.maxPatchWork)));
  const cost = (sx: number, sy: number, limit: number): number => {
    const ox = source.x + sx - box.x0, oy = source.y + sy - box.y0;
    let sum = 0;
    for (let k = 0; k < ring.length; k += 2) {
      const t = (ring[k + 1]! * W + ring[k]!) * 4, s = ((ring[k + 1]! + oy) * W + ring[k]! + ox) * 4;
      const dr = data[t]! - data[s]!, dg = data[t + 1]! - data[s + 1]!, db = data[t + 2]! - data[s + 2]!;
      sum += dr * dr + dg * dg + db * db;
      if (sum >= limit) return Infinity;
    }
    return sum;
  };
  let best = null as { sx: number; sy: number; cost: number } | null;
  const consider = (sx: number, sy: number) => {
    if (sx < 0 || sy < 0 || sx >= nx || sy >= ny || dirty(sx, sy)) return;
    const c = cost(sx, sy, best?.cost ?? Infinity);
    if (c < (best?.cost ?? Infinity)) best = { sx, sy, cost: c };
  };
  for (let sy = 0; sy < ny; sy += stride) for (let sx = 0; sx < nx; sx += stride) consider(sx, sy);
  if (best && stride > 1) {
    const { sx: cx, sy: cy } = best;
    for (let sy = cy - stride + 1; sy < cy + stride; sy++) for (let sx = cx - stride + 1; sx < cx + stride; sx++) consider(sx, sy);
  }
  if (!best) return null;
  return { ox: source.x + best.sx - box.x0, oy: source.y + best.sy - box.y0 };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

function seamStep(pixels: Uint8Array, holeMask: Uint8Array, win: PixelRect, protectedAt: (f: number) => boolean, W: number): number {
  let sum = 0, n = 0;
  for (let i = 0; i < holeMask.length; i++) {
    if (!holeMask[i]) continue;
    const x = i % win.width, y = (i / win.width) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= win.width || ny >= win.height) continue;
      const j = ny * win.width + nx;
      if (holeMask[j] || protectedAt((win.y + ny) * W + win.x + nx)) continue;
      for (let c = 0; c < 3; c++) sum += Math.abs(pixels[i * 4 + c]! - pixels[j * 4 + c]!);
      n += 3;
    }
  }
  return n ? sum / n : 0;
}

function cleanStep(data: Uint8Array, source: PixelRect, clean: Uint8Array, W: number): number {
  let sum = 0, n = 0;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x + 1 < source.width; x++) {
      const i = y * source.width + x;
      if (!clean[i] || !clean[i + 1]) continue;
      const f = ((source.y + y) * W + source.x + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(data[f + c]! - data[f + 4 + c]!);
      n += 3;
    }
  }
  return n ? sum / n : 0;
}

function sourcePixels(data: Uint8Array, source: PixelRect, W: number): Uint8Array {
  const out = new Uint8Array(source.width * source.height * 4);
  for (let y = 0; y < source.height; y++) {
    const s = ((source.y + y) * W + source.x) * 4;
    out.set(data.subarray(s, s + source.width * 4), y * source.width * 4);
  }
  return out;
}

/** Mean absolute 4-neighbour luma Laplacian over mask pixels whose four neighbours are also in the mask. */
function laplacian(pixels: Uint8Array, width: number, mask: Uint8Array): number {
  const luma = (i: number) => 0.299 * pixels[i * 4]! + 0.587 * pixels[i * 4 + 1]! + 0.114 * pixels[i * 4 + 2]!;
  const height = mask.length / width;
  let sum = 0, n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!mask[i] || !mask[i - 1] || !mask[i + 1] || !mask[i - width] || !mask[i + width]) continue;
      sum += Math.abs(4 * luma(i) - luma(i - 1) - luma(i + 1) - luma(i - width) - luma(i + width));
      n++;
    }
  }
  return n ? sum / n : 0;
}
