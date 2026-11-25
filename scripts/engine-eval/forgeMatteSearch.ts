import { generalImageCandidateChangeRectsFromBytes } from '@/lib/automation/generalImage/candidateChangeRects';
import type {
  MatteExpr,
  NormRect,
  PartId,
  PartRef,
  PixelRect,
  Raster,
  ResolvedMatte,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { inferRequestedTextBadgeColour, overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  buildTier0SceneModel,
  extractMarkComponentMask,
  normalizedBoxToPixelBox,
  SCENE_MODEL_GRID,
  type SceneModel,
} from '@/lib/automation/generalImage/sceneModel';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectBackgroundFill';

export interface NamedAtlasPart {
  readonly id: PartId;
  readonly pick: number;
  readonly kind: string;
  readonly mask: Uint8Array;
  readonly reliable: boolean;
  readonly fromOracleSeed: boolean;
}

export interface Tier0MatteAtlas {
  readonly width: number;
  readonly height: number;
  readonly parts: readonly NamedAtlasPart[];
  readonly byId: ReadonlyMap<PartId, NamedAtlasPart>;
  readonly byPick: ReadonlyMap<number, NamedAtlasPart>;
  readonly scene: SceneModel | null;
}

function maskHasAny(mask: Uint8Array): boolean {
  for (let i = 0; i < mask.length; i++) if (mask[i]! >= 128) return true;
  return false;
}

function resizeMask(mask: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array {
  if (srcW === dstW && srcH === dstH) return mask.slice();
  return upsampleAlpha8Bilinear(mask, srcW, srcH, dstW, dstH);
}

/** Finds interior holes (background-coloured pockets enclosed by the product silhouette). */
export function computeHolesOf(mask: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const pushIfEmpty = (idx: number) => {
    if (visited[idx] || mask[idx]! >= 128) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };
  for (let x = 0; x < width; x++) {
    pushIfEmpty(x);
    pushIfEmpty((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    pushIfEmpty(y * width);
    pushIfEmpty(y * width + (width - 1));
  }
  while (head < tail) {
    const idx = queue[head++]!;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) pushIfEmpty(idx - 1);
    if (x + 1 < width) pushIfEmpty(idx + 1);
    if (y > 0) pushIfEmpty(idx - width);
    if (y + 1 < height) pushIfEmpty(idx + width);
  }
  const holes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (mask[i]! < 128 && !visited[i]) holes[i] = 255;
  }
  return holes;
}

/** Computes a ring band of width `px` around a matte (`dilate(m, px) \ erode(m, px)` or outer ring). */
export function computeRing(mask: Uint8Array, width: number, height: number, px: number): Uint8Array {
  const radius = Math.max(1, Math.min(24, Math.round(Math.abs(px))));
  const binary = Uint8Array.from(mask, v => (v >= 128 ? 1 : 0));
  const outer = dilate(binary, width, height, radius);
  const inner = px < 0 ? erode(binary, width, height, radius) : binary;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    out[i] = outer[i]! && !inner[i]! ? 255 : 0;
  }
  return out;
}

/** Classical `auto-hardware` extractor inside a product matte: neutral bright metal rims, handles, and dark cavities. */
function extractAutoHardwareMask(photo: Raster, product: Uint8Array): Uint8Array | null {
  const { width, height, data } = photo;
  const n = width * height;
  const sats: number[] = [];
  for (let i = 0; i < n; i++) {
    if (product[i]! < 128) continue;
    const o = i * 4;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma > 236 && maxC - minC < 14) continue;
    if (luma < 28) continue;
    sats.push((maxC - minC) / Math.max(1, maxC));
  }
  if (sats.length < 32) return null;
  sats.sort((a, b) => a - b);
  const medSat = sats[Math.floor(sats.length * 0.5)]!;
  const isChromatic = medSat >= 0.14;
  const hw = new Uint8Array(n);
  let hits = 0;
  for (let i = 0; i < n; i++) {
    if (product[i]! < 128) continue;
    const o = i * 4;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = (maxC - minC) / Math.max(1, maxC);
    const isHole = luma > 236 && maxC - minC < 14;
    const isDark = luma < 28;
    const isNeutralRim = isChromatic && sat < medSat * 0.35 && luma > 120;
    if (isHole || isDark || isNeutralRim) {
      hw[i] = 255;
      hits++;
    }
  }
  return hits >= 8 && hits < n * 0.85 ? hw : null;
}

/** Classical detector for detached non-backdrop pixels sitting in the outer studio margin (captions/specks). */
function extractMarginDetachedMask(photo: Raster, product: Uint8Array, backdropRgb: readonly [number, number, number]): Uint8Array | null {
  const { width, height, data } = photo;
  const n = width * height;
  const prodBin = Uint8Array.from(product, v => (v >= 128 ? 1 : 0));
  const paddedProd = dilate(prodBin, width, height, 4);
  const mask = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (paddedProd[i]) continue;
    const o = i * 4;
    const d = Math.max(
      Math.abs(data[o]! - backdropRgb[0]),
      Math.abs(data[o + 1]! - backdropRgb[1]),
      Math.abs(data[o + 2]! - backdropRgb[2]),
    );
    if (d >= 20) {
      mask[i] = 255;
      count++;
    }
  }
  return count >= 6 && count < n * 0.25 ? mask : null;
}

/**
 * Detector-seeded mark segmentation using `near` ONLY as a detector seed (never rasterising a rectangle).
 * Compares pixels inside the seed neighbourhood against the immediate surround ring to isolate foreground marks/strokes.
 */
function extractDetectorSeededMark(photo: Raster, near: NormRect, request?: string): readonly { readonly id: string; readonly mask: Uint8Array }[] {
  const { width, height, data } = photo;
  const box = normalizedBoxToPixelBox(near, { width, height });
  const results: { id: string; mask: Uint8Array }[] = [];

  // 1. Reuse v3scene1's component-based mark extractor seeded by `near`.
  const comp = extractMarkComponentMask(photo, box, 14);
  if (comp && maskHasAny(comp.mask)) {
    results.push({ id: 'seed_mark_component', mask: comp.mask });
  }

  // 2. If chromatic text/overlay colour is requested or strongly present in `near`, seed overlayStrokeFootprint.
  const colour = request ? inferRequestedTextBadgeColour([request], { isText: true, isBadge: true }) : null;
  const perm = new Uint8Array(width * height);
  const padX = Math.max(4, Math.round(box.width * 0.1));
  const padY = Math.max(4, Math.round(box.height * 0.1));
  const x0 = Math.max(0, box.x - padX);
  const y0 = Math.max(0, box.y - padY);
  const x1 = Math.min(width, box.x + box.width + padX);
  const y1 = Math.min(height, box.y + box.height + padY);
  for (let y = y0; y < y1; y++) perm.fill(255, y * width + x0, y * width + x1);

  if (colour) {
    const fp = overlayStrokeFootprint(data, width, height, colour, undefined, perm);
    if (fp && maskHasAny(fp.core)) {
      results.push({ id: 'seed_overlay_stroke', mask: fp.core });
    }
    if (fp && maskHasAny(fp.alpha)) {
      results.push({ id: 'seed_overlay_footprint', mask: fp.alpha });
    }
  }

  // 3. Local surround-contrast colour cluster detector inside `near` (for translucent text, neutral captions, or specks).
  const ringPad = Math.max(8, Math.min(20, Math.round(Math.min(box.width, box.height) * 0.25)));
  const rx0 = Math.max(0, box.x - ringPad);
  const ry0 = Math.max(0, box.y - ringPad);
  const rx1 = Math.min(width, box.x + box.width + ringPad);
  const ry1 = Math.min(height, box.y + box.height + ringPad);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) continue;
      const o = (y * width + x) * 4;
      rs.push(data[o]!);
      gs.push(data[o + 1]!);
      bs.push(data[o + 2]!);
    }
  }
  if (rs.length >= 16) {
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mr = rs[Math.floor(rs.length / 2)]!;
    const mg = gs[Math.floor(gs.length / 2)]!;
    const mb = bs[Math.floor(bs.length / 2)]!;
    const spread = Math.max(
      rs[Math.floor(rs.length * 0.9)]! - rs[Math.floor(rs.length * 0.1)]!,
      gs[Math.floor(gs.length * 0.9)]! - gs[Math.floor(gs.length * 0.1)]!,
      bs[Math.floor(bs.length * 0.9)]! - bs[Math.floor(bs.length * 0.1)]!,
    );
    const thresh = Math.max(18, Math.min(54, Math.round(spread * 0.65 + 16)));
    const contrastMask = new Uint8Array(width * height);
    let hits = 0;
    for (let y = box.y; y < Math.min(height, box.y + box.height); y++) {
      for (let x = box.x; x < Math.min(width, box.x + box.width); x++) {
        const o = (y * width + x) * 4;
        const d = Math.max(
          Math.abs(data[o]! - mr),
          Math.abs(data[o + 1]! - mg),
          Math.abs(data[o + 2]! - mb),
        );
        if (d >= thresh) {
          contrastMask[y * width + x] = 255;
          hits++;
        }
      }
    }
    if (hits >= 4) {
      results.push({ id: 'seed_local_contrast', mask: contrastMask });
    }
  }

  return results;
}

/**
 * Builds the Tier-0 part atlas on the photo's native grid (or working grid) reusing `cx/v3scene1` Tier-0.
 * When `oracleNear` is passed, it is used strictly as a detector seed (never rasterised as a rectangle).
 */
export function buildTier0MatteAtlas(
  photo: Raster,
  options: { readonly request?: string; readonly oracleNear?: NormRect | null } = {},
): Tier0MatteAtlas {
  const { width, height } = photo;
  const encoded = encodeGeneralImagePixels(width, height, photo.data);
  const scene = encoded
    ? buildTier0SceneModel({
        pixels: encoded,
        nativeSize: { width, height },
        documentRevision: 'forge-kt1',
      })
    : null;

  const parts: NamedAtlasPart[] = [];
  const byId = new Map<PartId, NamedAtlasPart>();
  const byPick = new Map<number, NamedAtlasPart>();
  const addPart = (id: PartId, kind: string, rawMask: Uint8Array, reliable: boolean, fromOracleSeed: boolean) => {
    if (byId.has(id) || !maskHasAny(rawMask)) return;
    const pick = parts.length + 1;
    const entry: NamedAtlasPart = { id, pick, kind, mask: rawMask, reliable, fromOracleSeed };
    parts.push(entry);
    byId.set(id, entry);
    byPick.set(pick, entry);
  };

  let productMask: Uint8Array | null = null;
  if (scene) {
    const working = scene.geometry.working;
    for (const part of scene.listParts()) {
      const wMask = part.mask.resolveWorkingMask();
      const mask = resizeMask(wMask, working.width, working.height, width, height);
      addPart(part.name, part.kind, mask, !part.unreliable, false);
      if (part.name === 'product' && !productMask) productMask = mask;
    }
    // Add `auto-hardware` (classical neutral/metallic hardware + holes inside product) as a device-owned part.
    if (productMask) {
      const hw = extractAutoHardwareMask(photo, productMask);
      if (hw) addPart('auto_hardware', 'hardware', hw, true, false);
      if (scene.geometry.backdropRgb) {
        const marginDetached = extractMarginDetachedMask(photo, productMask, scene.geometry.backdropRgb);
        if (marginDetached) addPart('margin_detached', 'mark', marginDetached, true, false);
      }
    }
  }

  // Global unseeded chromatic overlay-text stroke detector (works without any `near` box when prompt names a colour).
  const reqColour = options.request ? inferRequestedTextBadgeColour([options.request], { isText: true, isBadge: true }) : null;
  for (const colour of reqColour ? [reqColour] : (['red', 'blue'] as const)) {
    const fp = overlayStrokeFootprint(photo.data, width, height, colour);
    if (fp && maskHasAny(fp.core)) {
      addPart(`global_stroke_${colour}`, 'text', fp.core, true, false);
    }
    if (fp && maskHasAny(fp.alpha)) {
      addPart(`global_footprint_${colour}`, 'text', fp.alpha, true, false);
    }
  }

  // Whole-canvas reference (for frame/straighten/global ops where `where = full_canvas`).
  addPart('full_frame', 'frame', new Uint8Array(width * height).fill(255), true, false);

  // Arm B: optional oracle `near` box passed strictly as a detector seed (never rasterised!).
  if (options.oracleNear) {
    for (const seeded of extractDetectorSeededMark(photo, options.oracleNear, options.request)) {
      addPart(seeded.id, 'mark', seeded.mask, true, true);
    }
  }

  return { width, height, parts, byId, byPick, scene };
}

function resolveRef(ref: PartRef, atlas: Tier0MatteAtlas): { readonly mask: Uint8Array; readonly reliable: boolean } | null {
  const part = 'pick' in ref ? atlas.byPick.get(ref.pick) : atlas.byId.get(ref.part);
  return part ? { mask: part.mask, reliable: part.reliable } : null;
}

/**
 * Evaluates a `MatteExpr` strictly over grounded parts in `atlas`.
 * Has no code path that rasterises a rectangle (D1).
 */
export function evaluateMatteExpr(
  expr: MatteExpr,
  atlas: Tier0MatteAtlas,
): { readonly alpha: Uint8Array; readonly reliable: boolean } {
  const n = atlas.width * atlas.height;
  if ('pick' in expr || 'part' in expr) {
    const found = resolveRef(expr, atlas);
    return found ? { alpha: found.mask.slice(), reliable: found.reliable } : { alpha: new Uint8Array(n), reliable: false };
  }
  if ('not' in expr) {
    const inner = evaluateMatteExpr(expr.not, atlas);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = 255 - inner.alpha[i]!;
    return { alpha: out, reliable: inner.reliable };
  }
  if ('holesOf' in expr) {
    const inner = evaluateMatteExpr(expr.holesOf, atlas);
    return { alpha: computeHolesOf(inner.alpha, atlas.width, atlas.height), reliable: inner.reliable };
  }
  if ('ring' in expr) {
    const inner = evaluateMatteExpr(expr.ring, atlas);
    return { alpha: computeRing(inner.alpha, atlas.width, atlas.height, expr.px), reliable: inner.reliable };
  }
  if ('union' in expr) {
    const out = new Uint8Array(n);
    let reliable = expr.union.length > 0;
    for (const child of expr.union) {
      const res = evaluateMatteExpr(child, atlas);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) if (res.alpha[i]! > out[i]!) out[i] = res.alpha[i]!;
    }
    return { alpha: out, reliable };
  }
  if ('intersect' in expr) {
    if (expr.intersect.length === 0) return { alpha: new Uint8Array(n), reliable: false };
    const first = evaluateMatteExpr(expr.intersect[0]!, atlas);
    const out = first.alpha.slice();
    let reliable = first.reliable;
    for (let k = 1; k < expr.intersect.length; k++) {
      const res = evaluateMatteExpr(expr.intersect[k]!, atlas);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) if (res.alpha[i]! < out[i]!) out[i] = res.alpha[i]!;
    }
    return { alpha: out, reliable };
  }
  // minus: [a, b] -> clamp01(a - b)
  const left = evaluateMatteExpr(expr.minus[0], atlas);
  const right = evaluateMatteExpr(expr.minus[1], atlas);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(0, left.alpha[i]! - right.alpha[i]!);
  return { alpha: out, reliable: left.reliable && right.reliable };
}

/** Resolves `clamp01(where - max(protect))` and returns ROI, alpha, boundary ring band, and reliability. */
export function resolveMatteFromAtlas(
  where: MatteExpr,
  protect: MatteExpr | undefined,
  atlas: Tier0MatteAtlas,
): ResolvedMatte {
  const w = evaluateMatteExpr(where, atlas);
  const p = protect ? evaluateMatteExpr(protect, atlas) : null;
  const n = atlas.width * atlas.height;
  const alpha = new Uint8Array(n);
  let minX = atlas.width;
  let minY = atlas.height;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < n; i++) {
    const val = p ? Math.max(0, w.alpha[i]! - p.alpha[i]!) : w.alpha[i]!;
    alpha[i] = val;
    if (val > 0) {
      const x = i % atlas.width;
      const y = (i - x) / atlas.width;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const roi: PixelRect = maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : { x: 0, y: 0, width: 0, height: 0 };
  const band = computeRing(alpha, atlas.width, atlas.height, 4);
  return { roi, alpha, band, reliable: w.reliable && (p ? p.reliable : true) };
}

/**
 * Device-owned matte composite: `out = base * (1 - alpha) + source * alpha`.
 * Guarantees exact byte equality everywhere `alpha === 0` regardless of what `source` contains.
 */
export function compositeThroughMatte(base: Raster, source: Raster, alpha: Uint8Array): Raster {
  const out = base.data.slice();
  const n = base.width * base.height;
  for (let i = 0; i < n; i++) {
    const a = alpha[i]!;
    if (a === 0) continue;
    const o = i * 4;
    if (a === 255) {
      out[o] = source.data[o]!;
      out[o + 1] = source.data[o + 1]!;
      out[o + 2] = source.data[o + 2]!;
      out[o + 3] = base.data[o + 3]!;
    } else {
      const t = a / 255;
      const inv = 1 - t;
      out[o] = Math.round(source.data[o]! * t + base.data[o]! * inv);
      out[o + 1] = Math.round(source.data[o + 1]! * t + base.data[o + 1]! * inv);
      out[o + 2] = Math.round(source.data[o + 2]! * t + base.data[o + 2]! * inv);
      out[o + 3] = base.data[o + 3]!;
    }
  }
  return { width: base.width, height: base.height, data: out };
}

/** Hostile-source invariant check: fills every pixel with inverted garbage and verifies 0 outside-matte delta. */
export function verifyZeroOutsideMatteDelta(base: Raster, alpha: Uint8Array): number {
  const hostile = new Uint8Array(base.data.length);
  for (let i = 0; i < base.data.length; i += 4) {
    hostile[i] = 255 - base.data[i]!;
    hostile[i + 1] = (base.data[i + 1]! + 127) & 255;
    hostile[i + 2] = base.data[i + 2]! ^ 0xff;
    hostile[i + 3] = 255;
  }
  const composited = compositeThroughMatte(base, { width: base.width, height: base.height, data: hostile }, alpha);
  let maxOutsideDelta = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]! > 0) continue;
    const o = i * 4;
    const d = Math.max(
      Math.abs(base.data[o]! - composited.data[o]!),
      Math.abs(base.data[o + 1]! - composited.data[o + 1]!),
      Math.abs(base.data[o + 2]! - composited.data[o + 2]!),
      Math.abs(base.data[o + 3]! - composited.data[o + 3]!),
    );
    if (d > maxOutsideDelta) maxOutsideDelta = d;
  }
  return maxOutsideDelta;
}

/** Counts atomic part references (terms) in a `MatteExpr`. */
export function countMatteExprTerms(expr: MatteExpr): number {
  if ('pick' in expr || 'part' in expr) return 1;
  if ('not' in expr) return countMatteExprTerms(expr.not);
  if ('holesOf' in expr) return countMatteExprTerms(expr.holesOf);
  if ('ring' in expr) return countMatteExprTerms(expr.ring);
  if ('minus' in expr) return countMatteExprTerms(expr.minus[0]) + countMatteExprTerms(expr.minus[1]);
  if ('union' in expr) return expr.union.reduce((sum, item) => sum + countMatteExprTerms(item), 0);
  return expr.intersect.reduce((sum, item) => sum + countMatteExprTerms(item), 0);
}

/** Binary IoU between two masks (threshold 128 on 0..255 alpha). */
export function computeMaskIoU(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const ba = a[i]! >= 128;
    const bb = b[i]! >= 128;
    if (ba && bb) inter++;
    if (ba || bb) union++;
  }
  return union === 0 ? 1 : inter / union;
}

export interface MatteSearchResult {
  readonly expr: MatteExpr;
  readonly terms: number;
  readonly iou: number;
  readonly alpha: Uint8Array;
  readonly usedOracleSeed: boolean;
}

interface CandidateBitTerm {
  readonly expr: MatteExpr;
  readonly terms: number;
  readonly bits: Uint32Array;
  readonly count: number;
  readonly iou: number;
  readonly overlap: number;
  readonly usedOracleSeed: boolean;
}

function popcount32(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function packMaskBits(mask: Uint8Array, width: number, height: number, step: number): { readonly bits: Uint32Array; readonly count: number } {
  const sw = Math.ceil(width / step);
  const sh = Math.ceil(height / step);
  const total = sw * sh;
  const words = Math.ceil(total / 32);
  const bits = new Uint32Array(words);
  let count = 0;
  let bitIdx = 0;
  for (let y = 0; y < height; y += step) {
    const row = y * width;
    for (let x = 0; x < width; x += step) {
      if (mask[row + x]! >= 128) {
        bits[bitIdx >>> 5]! |= 1 << (bitIdx & 31);
        count++;
      }
      bitIdx++;
    }
  }
  return { bits, count };
}

function bitIou(a: Uint32Array, aCount: number, t: Uint32Array, tCount: number): { readonly iou: number; readonly overlap: number } {
  let inter = 0;
  for (let i = 0; i < a.length; i++) {
    const w = a[i]! & t[i]!;
    if (w !== 0) inter += popcount32(w);
  }
  const union = aCount + tCount - inter;
  return {
    iou: union === 0 ? 1 : inter / union,
    overlap: tCount > 0 ? inter / tCount : 0,
  };
}

/**
 * Exhaustive bounded search over <=3-term `MatteExpr` built from `atlas` parts (plus `not`, `holesOf`, `ring`,
 * `union`, `intersect`, `minus`) to maximize IoU against `targetMask`.
 * Uses packed bitsets during candidate enumeration, then re-evaluates top candidates at exact native resolution.
 */
export function searchBestMatteExpr(
  targetMask: Uint8Array,
  atlas: Tier0MatteAtlas,
  maxTerms = 3,
): MatteSearchResult {
  const { width, height } = atlas;
  // Subsample large frames only for bitset screening; exact native IoU is always computed for finalists.
  const step = Math.max(1, Math.floor(Math.max(width, height) / 256));
  const sw = Math.ceil(width / step);
  const sh = Math.ceil(height / step);
  const totalBits = sw * sh;
  const tailMask = totalBits % 32 === 0 ? 0xffff_ffff : ((1 << (totalBits % 32)) - 1) >>> 0;

  const targetPacked = packMaskBits(targetMask, width, height, step);
  const targetBits = targetPacked.bits;
  const targetCount = targetPacked.count;
  const candidates: CandidateBitTerm[] = [];

  const makeTerm = (expr: MatteExpr, bits: Uint32Array, count: number, terms: number, usedOracleSeed: boolean): CandidateBitTerm => {
    const { iou, overlap } = bitIou(bits, count, targetBits, targetCount);
    return { expr, terms, bits, count, iou, overlap, usedOracleSeed };
  };

  for (const part of atlas.parts) {
    const ref: PartRef = { part: part.id };
    const packed = packMaskBits(part.mask, width, height, step);
    candidates.push(makeTerm(ref, packed.bits, packed.count, 1, part.fromOracleSeed));
    if (part.id !== 'full_frame') {
      const inv = new Uint32Array(packed.bits.length);
      for (let i = 0; i < inv.length; i++) inv[i] = ~packed.bits[i]!;
      inv[inv.length - 1]! &= tailMask;
      candidates.push(makeTerm({ not: ref }, inv, totalBits - packed.count, 1, part.fromOracleSeed));
      if (part.kind === 'product') {
        const holes = computeHolesOf(part.mask, width, height);
        if (maskHasAny(holes)) {
          const hp = packMaskBits(holes, width, height, step);
          candidates.push(makeTerm({ holesOf: ref }, hp.bits, hp.count, 1, part.fromOracleSeed));
        }
      }
      if (part.kind === 'mark' || part.kind === 'text' || part.kind === 'logo') {
        for (const px of [2, 4]) {
          const ring = computeRing(part.mask, width, height, px);
          const expanded = new Uint8Array(part.mask.length);
          for (let i = 0; i < part.mask.length; i++) expanded[i] = Math.max(part.mask[i]!, ring[i]!);
          const ep = packMaskBits(expanded, width, height, step);
          candidates.push(makeTerm({ union: [ref, { ring: ref, px }] }, ep.bits, ep.count, 2, part.fromOracleSeed));
        }
      }
    }
  }

  const finalists: CandidateBitTerm[] = [];
  const consider = (cand: CandidateBitTerm) => {
    if (finalists.length < 6) {
      finalists.push(cand);
      finalists.sort((a, b) => b.iou - a.iou);
    } else if (cand.iou > finalists[finalists.length - 1]!.iou) {
      finalists[finalists.length - 1] = cand;
      finalists.sort((a, b) => b.iou - a.iou);
    }
  };
  for (const c of candidates) consider(c);

  const combine = (a: CandidateBitTerm, b: CandidateBitTerm, op: 'union' | 'intersect' | 'minus'): CandidateBitTerm => {
    const bits = new Uint32Array(a.bits.length);
    let count = 0;
    if (op === 'union') {
      for (let i = 0; i < bits.length; i++) {
        const w = (a.bits[i]! | b.bits[i]!) >>> 0;
        bits[i] = w;
        if (w !== 0) count += popcount32(w);
      }
      return makeTerm({ union: [a.expr, b.expr] }, bits, count, a.terms + b.terms, a.usedOracleSeed || b.usedOracleSeed);
    }
    if (op === 'intersect') {
      for (let i = 0; i < bits.length; i++) {
        const w = (a.bits[i]! & b.bits[i]!) >>> 0;
        bits[i] = w;
        if (w !== 0) count += popcount32(w);
      }
      return makeTerm({ intersect: [a.expr, b.expr] }, bits, count, a.terms + b.terms, a.usedOracleSeed || b.usedOracleSeed);
    }
    for (let i = 0; i < bits.length; i++) {
      const w = (a.bits[i]! & ~b.bits[i]!) >>> 0;
      bits[i] = w;
      if (w !== 0) count += popcount32(w);
    }
    return makeTerm({ minus: [a.expr, b.expr] }, bits, count, a.terms + b.terms, a.usedOracleSeed || b.usedOracleSeed);
  };

  if (maxTerms >= 2 && (finalists[0]?.iou ?? 0) < 0.999) {
    const oneTerm = candidates.filter(c => c.terms === 1);
    const topByIou = [...oneTerm].sort((a, b) => b.iou - a.iou).slice(0, 12);
    const topByRecall = [...oneTerm].sort((a, b) => b.overlap - a.overlap).slice(0, 10);
    const subtractors = oneTerm.filter(c => {
      const id = 'part' in c.expr ? c.expr.part : '';
      return id.includes('shadow') || id.includes('hardware') || id.includes('corner') || id.includes('backdrop') || 'holesOf' in c.expr;
    });
    const pool = [...new Set<CandidateBitTerm>([...topByIou, ...topByRecall, ...subtractors])];

    const twoTerms: CandidateBitTerm[] = [];
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const a = pool[i]!;
        const b = pool[j]!;
        for (const op of ['union', 'intersect'] as const) {
          const res = combine(a, b, op);
          consider(res);
          if (res.iou >= Math.max(a.iou, b.iou) + 0.005) twoTerms.push(res);
        }
        const m1 = combine(a, b, 'minus');
        consider(m1);
        if (m1.iou >= a.iou + 0.005) twoTerms.push(m1);
        const m2 = combine(b, a, 'minus');
        consider(m2);
        if (m2.iou >= b.iou + 0.005) twoTerms.push(m2);
      }
    }

    if (maxTerms >= 3 && (finalists[0]?.iou ?? 0) < 0.999) {
      const topTwo = [...twoTerms].sort((a, b) => b.iou - a.iou).slice(0, 14);
      for (const pair of topTwo) {
        for (const atom of pool) {
          if (pair.terms + atom.terms > maxTerms) continue;
          for (const op of ['union', 'intersect', 'minus'] as const) {
            consider(combine(pair, atom, op));
          }
        }
      }
    }
  }

  // Evaluate top finalists at exact native resolution so reported IoU and alpha are 100% exact.
  let bestResult: MatteSearchResult | null = null;
  for (const fin of finalists) {
    const nativeAlpha = evaluateMatteExpr(fin.expr, atlas).alpha;
    const exactIou = Number(computeMaskIoU(nativeAlpha, targetMask).toFixed(4));
    if (!bestResult || exactIou > bestResult.iou) {
      bestResult = {
        expr: fin.expr,
        terms: fin.terms,
        iou: exactIou,
        alpha: nativeAlpha,
        usedOracleSeed: fin.usedOracleSeed,
      };
    }
  }
  return bestResult!;
}

/**
 * Extracts the real pixel change mask and bounding box of a saved consensus-passed draft
 * using `candidateChangeRects` to focus on meaningful edited clusters and drop 1–2 px JPEG noise.
 */
export function extractRealChangeMask(
  source: Raster,
  result: Raster,
  channelThreshold = 12,
): { readonly mask: Uint8Array; readonly normBox: NormRect; readonly changeRects: readonly PixelRect[]; readonly changedPixels: number } {
  const { width, height } = source;
  const n = width * height;
  if (result.width !== width || result.height !== height) {
    // Dimension-changing framing/upscale draft edits the entire canvas.
    return {
      mask: new Uint8Array(n).fill(255),
      normBox: { left: 0, top: 0, right: SCENE_MODEL_GRID, bottom: SCENE_MODEL_GRID },
      changeRects: [{ x: 0, y: 0, width, height }],
      changedPixels: n,
    };
  }
  const changeRects = generalImageCandidateChangeRectsFromBytes(width, height, source.data, result.data, null, 8);
  const mask = new Uint8Array(n);
  let changedPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const o = i * 4;
      const d = Math.max(
        Math.abs(source.data[o]! - result.data[o]!),
        Math.abs(source.data[o + 1]! - result.data[o + 1]!),
        Math.abs(source.data[o + 2]! - result.data[o + 2]!),
        Math.abs(source.data[o + 3]! - result.data[o + 3]!),
      );
      if (d > channelThreshold) {
        // Keep pixels inside any candidateChangeRects cluster when clusters exist, eliminating scattered noise.
        const inCluster = changeRects.length === 0 || changeRects.some(
          r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height,
        );
        if (inCluster) {
          mask[i] = 255;
          changedPixels++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  const normBox: NormRect = maxX >= minX && maxY >= minY
    ? {
        left: Math.max(0, Math.floor((minX * SCENE_MODEL_GRID) / width)),
        top: Math.max(0, Math.floor((minY * SCENE_MODEL_GRID) / height)),
        right: Math.min(SCENE_MODEL_GRID, Math.ceil(((maxX + 1) * SCENE_MODEL_GRID) / width)),
        bottom: Math.min(SCENE_MODEL_GRID, Math.ceil(((maxY + 1) * SCENE_MODEL_GRID) / height)),
      }
    : { left: 0, top: 0, right: SCENE_MODEL_GRID, bottom: SCENE_MODEL_GRID };
  return { mask, normBox, changeRects, changedPixels };
}
