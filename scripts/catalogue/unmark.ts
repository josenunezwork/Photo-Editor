/**
 * Removes a corner logo shared by at least three photos in a folder, leaving the rest of each photo untouched.
 * Photos without the shared logo are copied byte for byte; photos where the corner around the logo is not a plain
 * background (or touches the product) are held instead of guessed. Runs on this device only.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

import {
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
  findBrandMark,
  proposeDetachedCornerMarks,
  withBrandMarkPhotoScope,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/marketplace/brandMarks';
import { labelComponents } from '@/lib/marketplace/morphology';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { chooseMarketplaceCutout, estimateStudioSweepField, sampleStudioSweepAt } from '@/lib/marketplace/plainBackgroundCutout';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder, type DecodedSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { refuseHeldOutPath } from './batchJournal';

const CORNERS: readonly BrandMarkCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const SUPPORTED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const BASE_MASK_PADDING_PX = 4;
const JPEG_QUALITY = 95;
const SMALL_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const PW = BRAND_MARK_PATCH.width;
const PH = BRAND_MARK_PATCH.height;

export interface UnmarkOptions {
  readonly input: string;
  readonly out: string;
  readonly corner?: BrandMarkCorner;
}

export interface UnmarkPhotoReport {
  readonly file: string;
  readonly action: 'removed' | 'unchanged' | 'held';
  readonly hadLogo: boolean;
  readonly corners: readonly BrandMarkCorner[];
  readonly reason?: string;
}

export interface UnmarkSummary {
  readonly total: number;
  readonly removed: number;
  readonly unchanged: number;
  readonly held: number;
  readonly hadLogo: readonly string[];
  readonly leftOut: readonly string[];
  readonly rows: readonly UnmarkPhotoReport[];
  readonly out: string;
}

/** Parses CLI flags for `catalogue:unmark`. Accepts `--in` (or `--input`), `--out`, and optional `--corner`. */
export function parseUnmarkArgs(args: readonly string[]): UnmarkOptions {
  const given = new Map<string, string>();
  const flat: string[] = [];
  for (const arg of args) {
    if (arg === '--') continue;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq > 0) flat.push(arg.slice(0, eq), arg.slice(eq + 1));
    else flat.push(arg);
  }
  for (let i = 0; i < flat.length; i += 2) {
    const key = flat[i]!;
    const value = flat[i + 1];
    if (!['--in', '--input', '--out', '--corner'].includes(key)) {
      throw new Error(`${key} is not an option of catalogue:unmark.`);
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${key} needs a value.`);
    }
    const canonical = key === '--input' ? '--in' : key;
    if (given.has(canonical)) throw new Error(`${canonical} is given twice.`);
    given.set(canonical, value);
  }
  const input = given.get('--in');
  const out = given.get('--out');
  if (!input || !out) throw new Error('Give --in and --out.');
  const rawCorner = given.get('--corner');
  let corner: BrandMarkCorner | undefined;
  if (rawCorner !== undefined) {
    if (!CORNERS.includes(rawCorner as BrandMarkCorner)) {
      throw new Error(`--corner must be one of: ${CORNERS.join(', ')}.`);
    }
    corner = rawCorner as BrandMarkCorner;
  }
  const resolvedIn = resolve(refuseHeldOutPath(input));
  const resolvedOut = resolve(refuseHeldOutPath(out));
  if (resolvedIn === resolvedOut) {
    throw new Error('--out must be a different folder from --in.');
  }
  return { input: resolvedIn, out: resolvedOut, ...(corner ? { corner } : {}) };
}

const isRight = (corner: BrandMarkCorner) => corner.endsWith('right');
const isBottom = (corner: BrandMarkCorner) => corner.startsWith('bottom');

function medianValue(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

function isTransparentPhoto(image: BrandMarkRaster): boolean {
  const total = image.width * image.height;
  const stride = Math.max(1, Math.floor(total / 4096));
  let transparent = 0;
  for (let i = 0; i < total; i += stride) if (image.rgba[i * 4 + 3]! < 240) transparent++;
  return transparent > 20;
}

function centerFingerprint(image: BrandMarkRaster): Uint8Array {
  const out = new Uint8Array(16 * 16 * 3);
  const x0 = Math.floor(image.width * 0.15), x1 = Math.ceil(image.width * 0.85);
  const y0 = Math.floor(image.height * 0.15), y1 = Math.ceil(image.height * 0.78);
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  for (let gy = 0; gy < 16; gy++) {
    const sy0 = y0 + Math.floor(gy * bh / 16), sy1 = Math.max(sy0 + 1, y0 + Math.floor((gy + 1) * bh / 16));
    for (let gx = 0; gx < 16; gx++) {
      const sx0 = x0 + Math.floor(gx * bw / 16), sx1 = Math.max(sx0 + 1, x0 + Math.floor((gx + 1) * bw / 16));
      let r = 0, g = 0, b = 0, n = 0;
      const stepY = Math.max(1, Math.floor((sy1 - sy0) / 4)), stepX = Math.max(1, Math.floor((sx1 - sx0) / 4));
      for (let y = sy0; y < sy1; y += stepY) for (let x = sx0; x < sx1; x += stepX) {
        const p = (y * image.width + x) * 4;
        const a = image.rgba[p + 3]! / 255;
        r += image.rgba[p]! * a + 128 * (1 - a);
        g += image.rgba[p + 1]! * a + 128 * (1 - a);
        b += image.rgba[p + 2]! * a + 128 * (1 - a);
        n++;
      }
      const o = (gy * 16 + gx) * 3;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

function sameProduct(a: Uint8Array, b: Uint8Array): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!);
  return diff / a.length < BRAND_MARK_RULES.duplicateDifference;
}

function countDistinctProducts(fingerprints: readonly Uint8Array[], indices: readonly number[]): number {
  const n = indices.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (find(i) !== find(j) && sameProduct(fingerprints[indices[i]!]!, fingerprints[indices[j]!]!)) {
        parent[find(j)] = find(i);
      }
    }
  }
  let count = 0;
  for (let i = 0; i < n; i++) if (find(i) === i) count++;
  return count;
}

/** Samples a box to `PW × PH`, compositing transparent pixels over white and reporting opaque share. */
function samplePatch(image: BrandMarkRaster, box: BrandMarkBox): { readonly patch: Uint8Array; readonly opaqueShare: number } {
  const patch = new Uint8Array(PW * PH * 4);
  let opaqueCells = 0;
  for (let cy = 0; cy < PH; cy++) {
    const iy0 = Math.max(0, Math.floor(box.y + cy * box.height / PH));
    const iy1 = Math.min(image.height, Math.max(iy0 + 1, Math.ceil(box.y + (cy + 1) * box.height / PH)));
    for (let cx = 0; cx < PW; cx++) {
      const ix0 = Math.max(0, Math.floor(box.x + cx * box.width / PW));
      const ix1 = Math.min(image.width, Math.max(ix0 + 1, Math.ceil(box.x + (cx + 1) * box.width / PW)));
      let r = 0, g = 0, b = 0, aSum = 0, n = 0;
      for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) {
        const p = (y * image.width + x) * 4;
        const a = image.rgba[p + 3]! / 255;
        r += image.rgba[p]! * a + 255 * (1 - a);
        g += image.rgba[p + 1]! * a + 255 * (1 - a);
        b += image.rgba[p + 2]! * a + 255 * (1 - a);
        aSum += a;
        n++;
      }
      if (aSum / n >= 0.2) opaqueCells++;
      const o = (cy * PW + cx) * 4;
      patch[o] = Math.round(r / n); patch[o + 1] = Math.round(g / n); patch[o + 2] = Math.round(b / n); patch[o + 3] = 255;
    }
  }
  return { patch, opaqueShare: opaqueCells / (PW * PH) };
}

function patchScore(a: Uint8Array, b: Uint8Array, dx = 0, dy = 0): { correlation: number; difference: number } {
  const x0 = Math.max(0, dx), x1 = Math.min(PW, PW + dx);
  const y0 = Math.max(0, dy), y1 = Math.min(PH, PH + dy);
  const count = (x1 - x0) * (y1 - y0);
  if (count < 16) return { correlation: 0, difference: 255 };
  let meanA = 0, meanB = 0, diff = 0;
  const lumA = new Float64Array(count), lumB = new Float64Array(count);
  let k = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const pa = (y * PW + x) * 4, pb = ((y - dy) * PW + x - dx) * 4;
    const la = 0.299 * a[pa]! + 0.587 * a[pa + 1]! + 0.114 * a[pa + 2]!;
    const lb = 0.299 * b[pb]! + 0.587 * b[pb + 1]! + 0.114 * b[pb + 2]!;
    lumA[k] = la; lumB[k++] = lb;
    meanA += la; meanB += lb;
    diff += (Math.abs(a[pa]! - b[pb]!) + Math.abs(a[pa + 1]! - b[pb + 1]!) + Math.abs(a[pa + 2]! - b[pb + 2]!)) / 3;
  }
  meanA /= count; meanB /= count;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < count; i++) {
    const da = lumA[i]! - meanA, db = lumB[i]! - meanB;
    num += da * db; denA += da * da; denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return { correlation: den > 1e-3 ? num / den : 0, difference: diff / count };
}

function bestShiftedScore(a: Uint8Array, b: Uint8Array): { correlation: number; difference: number } {
  let best = patchScore(a, b, 0, 0);
  if (best.correlation >= 0.92 && best.difference <= 20) return best;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) {
    if (!dx && !dy) continue;
    const next = patchScore(a, b, dx, dy);
    if (next.correlation > best.correlation) best = next;
  }
  return best;
}

/** Finds detached opaque corner marks on photos whose corner outer edges are transparent. */
function proposeTransparentCornerMarks(image: BrandMarkRaster): readonly { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox }[] {
  const { width, height, rgba } = image;
  const R = BRAND_MARK_RULES;
  const cw = Math.max(24, Math.round(width * R.cornerWidth));
  const ch = Math.max(16, Math.round(height * R.cornerHeight));
  const out: { corner: BrandMarkCorner; box: BrandMarkBox }[] = [];
  for (const corner of CORNERS) {
    const wx = isRight(corner) ? width - cw : 0;
    const wy = isBottom(corner) ? height - ch : 0;
    const outerY = isBottom(corner) ? height - 1 : 0;
    const outerX = isRight(corner) ? width - 1 : 0;
    let edgeTotal = 0, edgeClear = 0;
    for (let x = wx; x < wx + cw; x++) { edgeTotal++; if (rgba[(outerY * width + x) * 4 + 3]! < 16) edgeClear++; }
    for (let y = wy; y < wy + ch; y++) { edgeTotal++; if (rgba[(y * width + outerX) * 4 + 3]! < 16) edgeClear++; }
    if (edgeClear < edgeTotal * 0.9) continue;

    const mask = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      if (rgba[((wy + y) * width + (wx + x)) * 4 + 3]! >= 24) mask[y * cw + x] = 1;
    }
    const cc = labelComponents(mask, cw, ch, 8);
    const innerX = isRight(corner) ? 0 : cw - 1;
    const innerY = isBottom(corner) ? 0 : ch - 1;
    let minX = cw, minY = ch, maxX = -1, maxY = -1;
    for (const comp of cc.components) {
      if (comp.pixels < 8) continue;
      const b = comp.box;
      const touchesInner = (b.x <= innerX && b.x + b.width - 1 >= innerX) || (b.y <= innerY && b.y + b.height - 1 >= innerY);
      if (touchesInner) continue;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.width > maxX) maxX = b.x + b.width;
      if (b.y + b.height > maxY) maxY = b.y + b.height;
    }
    if (maxX <= minX || maxY <= minY) continue;
    const box: BrandMarkBox = { x: wx + minX, y: wy + minY, width: maxX - minX, height: maxY - minY };
    const ix = isRight(corner) ? width - box.x - box.width : box.x;
    const iy = isBottom(corner) ? height - box.y - box.height : box.y;
    if (box.width >= width * R.minimumWidth && box.width <= width * R.maximumWidth
      && box.height >= height * R.minimumHeight && box.height <= height * R.maximumHeight
      && ix <= width * R.maximumInset && iy <= height * R.maximumInset) {
      out.push({ corner, box });
    }
  }
  return out;
}

function extractCornerCandidates(image: BrandMarkRaster): readonly { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox }[] {
  return isTransparentPhoto(image) ? proposeTransparentCornerMarks(image) : proposeDetachedCornerMarks(image);
}

interface CornerCandidate {
  readonly photo: number;
  readonly corner: BrandMarkCorner;
  readonly patch: Uint8Array;
  readonly widthFrac: number;
  readonly heightFrac: number;
  readonly insetXFrac: number;
  readonly insetYFrac: number;
  readonly widthMinFrac: number;
  readonly heightMinFrac: number;
  readonly insetXMinFrac: number;
  readonly insetYMinFrac: number;
}

interface CornerTemplate {
  readonly corner: BrandMarkCorner;
  readonly patch: Uint8Array;
  readonly anchors: readonly {
    readonly widthFrac: number;
    readonly heightFrac: number;
    readonly insetXFrac: number;
    readonly insetYFrac: number;
    readonly useMinEdge: boolean;
  }[];
}

/**
 * Complements `createBrandMarkLearner` for solid dark/colored badges without light interior pixels and for logos on
 * transparent PNG cutouts. Requires at least three distinct products per learned corner.
 */
function learnExtraCornerTemplates(
  candidates: readonly CornerCandidate[],
  fingerprints: readonly Uint8Array[],
  coveredCorners: ReadonlySet<BrandMarkCorner>,
  cornerFilter?: BrandMarkCorner,
): CornerTemplate[] {
  const eligible = candidates.filter(c => (!cornerFilter || c.corner === cornerFilter) && !coveredCorners.has(c.corner));
  if (eligible.length < BRAND_MARK_RULES.minimumWitnesses) return [];
  const parent = Int32Array.from({ length: eligible.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      if (eligible[i]!.corner !== eligible[j]!.corner || find(i) === find(j)) continue;
      const score = bestShiftedScore(eligible[i]!.patch, eligible[j]!.patch);
      if (score.correlation >= BRAND_MARK_RULES.learnCorrelation && score.difference <= BRAND_MARK_RULES.learnDifference) {
        parent[find(j)] = find(i);
      }
    }
  }
  const groups = new Map<number, CornerCandidate[]>();
  eligible.forEach((c, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(c); else groups.set(root, [c]);
  });
  const templates: CornerTemplate[] = [];
  for (const members of groups.values()) {
    if (countDistinctProducts(fingerprints, members.map(m => m.photo)) < BRAND_MARK_RULES.minimumWitnesses) continue;
    const patch = new Uint8Array(PW * PH * 4);
    for (let p = 0; p < PW * PH; p++) {
      for (let ch = 0; ch < 3; ch++) patch[p * 4 + ch] = Math.round(medianValue(members.map(m => m.patch[p * 4 + ch]!)));
      patch[p * 4 + 3] = 255;
    }
    templates.push({
      corner: members[0]!.corner,
      patch,
      anchors: [
        {
          widthFrac: medianValue(members.map(m => m.widthFrac)),
          heightFrac: medianValue(members.map(m => m.heightFrac)),
          insetXFrac: medianValue(members.map(m => m.insetXFrac)),
          insetYFrac: medianValue(members.map(m => m.insetYFrac)),
          useMinEdge: false,
        },
        {
          widthFrac: medianValue(members.map(m => m.widthMinFrac)),
          heightFrac: medianValue(members.map(m => m.heightMinFrac)),
          insetXFrac: medianValue(members.map(m => m.insetXMinFrac)),
          insetYFrac: medianValue(members.map(m => m.insetYMinFrac)),
          useMinEdge: true,
        },
      ],
    });
  }
  return templates;
}

function matchCornerTemplate(
  image: BrandMarkRaster,
  templates: readonly CornerTemplate[],
  corner: BrandMarkCorner,
  detachedForCorner: readonly BrandMarkBox[],
): BrandMarkBox | null {
  const forCorner = templates.filter(t => t.corner === corner);
  if (!forCorner.length) return null;
  let bestBox: BrandMarkBox | null = null;
  let bestCorr = 0;
  for (const box of detachedForCorner) {
    const sampled = samplePatch(image, box);
    if (sampled.opaqueShare < 0.2) continue;
    for (const template of forCorner) {
      const score = bestShiftedScore(template.patch, sampled.patch);
      if (score.correlation >= BRAND_MARK_RULES.matchCorrelation && score.difference <= BRAND_MARK_RULES.matchDifference && score.correlation > bestCorr) {
        bestCorr = score.correlation;
        bestBox = box;
      }
    }
  }
  if (bestBox) return bestBox;
  // Also probe learned anchor placements so a logo on a busy corner or touching the product is caught and held.
  const u = Math.min(image.width, image.height);
  for (const template of forCorner) {
    for (const anchor of template.anchors) {
      const bw = Math.round(anchor.useMinEdge ? u * anchor.widthFrac : image.width * anchor.widthFrac);
      const bh = Math.round(anchor.useMinEdge ? u * anchor.heightFrac : image.height * anchor.heightFrac);
      if (bw < 16 || bh < 8 || bw > image.width * 0.4 || bh > image.height * 0.2) continue;
      const baseIx = Math.round(anchor.useMinEdge ? u * anchor.insetXFrac : image.width * anchor.insetXFrac);
      const baseIy = Math.round(anchor.useMinEdge ? u * anchor.insetYFrac : image.height * anchor.insetYFrac);
      const baseX = isRight(corner) ? image.width - baseIx - bw : baseIx;
      const baseY = isBottom(corner) ? image.height - baseIy - bh : baseIy;
      const stepX = Math.max(2, Math.round(bw * 0.04));
      const stepY = Math.max(2, Math.round(bh * 0.06));
      for (let dy = -2 * stepY; dy <= 2 * stepY; dy += stepY) {
        for (let dx = -2 * stepX; dx <= 2 * stepX; dx += stepX) {
          const x = baseX + dx, y = baseY + dy;
          if (x < 0 || y < 0 || x + bw > image.width || y + bh > image.height) continue;
          const box = { x, y, width: bw, height: bh };
          const sampled = samplePatch(image, box);
          if (sampled.opaqueShare < 0.2) continue;
          const score = patchScore(template.patch, sampled.patch, 0, 0);
          if (score.correlation >= BRAND_MARK_RULES.matchCorrelation && score.difference <= BRAND_MARK_RULES.matchDifference && score.correlation > bestCorr) {
            bestCorr = score.correlation;
            bestBox = box;
          }
        }
      }
    }
  }
  return bestBox;
}

function markSetToCornerTemplates(markSet: BrandMarkSet): CornerTemplate[] {
  return markSet.templates.map(t => ({
    corner: t.corner,
    patch: t.patchRgba,
    anchors: t.scaleAnchors.map(a => ({
      widthFrac: a.widthFraction,
      heightFrac: a.heightFraction,
      insetXFrac: a.insetXFraction,
      insetYFrac: a.insetYFraction,
      useMinEdge: false,
    })),
  }));
}

function detectMarksOnWorking(
  working: BrandMarkRaster,
  markSet: BrandMarkSet,
  extraTemplates: readonly CornerTemplate[],
): { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox }[] {
  const hits: { corner: BrandMarkCorner; box: BrandMarkBox }[] = [];
  const transparent = isTransparentPhoto(working);
  if (!transparent && markSet.templates.length > 0) {
    const standardCorners = [...new Set(markSet.templates.map(t => t.corner))];
    for (const corner of standardCorners) {
      const subSet = standardCorners.length === 1 ? markSet : { ...markSet, templates: markSet.templates.filter(t => t.corner === corner) };
      const found = findBrandMark(working, subSet);
      if (found) hits.push({ corner: found.corner, box: found.box });
    }
  }
  const hitCorners = new Set(hits.map(h => h.corner));
  const fallbackList = transparent ? [...markSetToCornerTemplates(markSet), ...extraTemplates] : extraTemplates;
  const fallbackCorners = [...new Set(fallbackList.map(t => t.corner))].filter(c => !hitCorners.has(c));
  if (fallbackCorners.length > 0) {
    const detached = extractCornerCandidates(working);
    for (const corner of fallbackCorners) {
      const boxes = detached.filter(d => d.corner === corner).map(d => d.box);
      const box = matchCornerTemplate(working, fallbackList, corner, boxes);
      if (box) hits.push({ corner, box });
    }
  }
  return hits;
}

interface BoxBounds { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** Maps a working-grid box to full resolution and tightens it to exact logo ink bounds when the local ROI border is plain. */
function refineFullResBox(
  source: BrandMarkRaster,
  smallBox: BrandMarkBox,
  working: BrandMarkRaster,
  transparentBackdrop: boolean,
): BrandMarkBox {
  if (working.width === source.width && working.height === source.height) return smallBox;
  const sx = source.width / working.width;
  const sy = source.height / working.height;
  const mapped: BrandMarkBox = {
    x: Math.max(0, Math.floor(smallBox.x * sx)),
    y: Math.max(0, Math.floor(smallBox.y * sy)),
    width: Math.min(source.width, Math.ceil((smallBox.x + smallBox.width) * sx)) - Math.max(0, Math.floor(smallBox.x * sx)),
    height: Math.min(source.height, Math.ceil((smallBox.y + smallBox.height) * sy)) - Math.max(0, Math.floor(smallBox.y * sy)),
  };
  const margin = Math.max(4, Math.ceil(Math.max(sx, sy)) + 2);
  const rx0 = Math.max(0, mapped.x - margin);
  const ry0 = Math.max(0, mapped.y - margin);
  const rx1 = Math.min(source.width, mapped.x + mapped.width + margin);
  const ry1 = Math.min(source.height, mapped.y + mapped.height + margin);
  const { width, rgba } = source;

  let minX = rx1, minY = ry1, maxX = rx0 - 1, maxY = ry0 - 1;
  if (transparentBackdrop) {
    for (let x = rx0; x < rx1; x++) {
      if (rgba[(ry0 * width + x) * 4 + 3]! >= 16 || rgba[((ry1 - 1) * width + x) * 4 + 3]! >= 16) return mapped;
    }
    for (let y = ry0; y < ry1; y++) {
      if (rgba[(y * width + rx0) * 4 + 3]! >= 16 || rgba[(y * width + (rx1 - 1)) * 4 + 3]! >= 16) return mapped;
    }
    for (let y = ry0 + 1; y < ry1 - 1; y++) for (let x = rx0 + 1; x < rx1 - 1; x++) {
      if (rgba[(y * width + x) * 4 + 3]! >= 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  } else {
    const pr: number[] = [], pg: number[] = [], pb: number[] = [];
    const sample = (x: number, y: number) => {
      const p = (y * width + x) * 4;
      pr.push(rgba[p]!); pg.push(rgba[p + 1]!); pb.push(rgba[p + 2]!);
    };
    for (let x = rx0; x < rx1; x++) { sample(x, ry0); sample(x, ry1 - 1); }
    for (let y = ry0 + 1; y < ry1 - 1; y++) { sample(rx0, y); sample(rx1 - 1, y); }
    const mr = medianValue(pr), mg = medianValue(pg), mb = medianValue(pb);
    let plainCount = 0;
    for (let k = 0; k < pr.length; k++) {
      if (Math.max(Math.abs(pr[k]! - mr), Math.abs(pg[k]! - mg), Math.abs(pb[k]! - mb)) <= BRAND_MARK_RULES.inkDistance) plainCount++;
    }
    if (plainCount < pr.length * 0.9) return mapped;
    for (let y = ry0 + 1; y < ry1 - 1; y++) for (let x = rx0 + 1; x < rx1 - 1; x++) {
      const p = (y * width + x) * 4;
      if (Math.max(Math.abs(rgba[p]! - mr), Math.abs(rgba[p + 1]! - mg), Math.abs(rgba[p + 2]! - mb)) > BRAND_MARK_RULES.inkDistance) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const tw = maxX - minX + 1, th = maxY - minY + 1;
  if (tw < mapped.width * 0.5 || th < mapped.height * 0.5) return mapped;
  return { x: minX, y: minY, width: tw, height: th };
}

interface WorkingAnalysis {
  readonly plain: true;
  readonly transparentBackdrop: boolean;
  readonly sweep: ReturnType<typeof estimateStudioSweepField>;
  readonly fallbackRgb: readonly [number, number, number];
  readonly fgCc: ReturnType<typeof labelComponents>;
  readonly byId: ReadonlyMap<number, ReturnType<typeof labelComponents>['components'][number]>;
}

/**
 * Evaluates photo-level plainness (opaque studio backdrop or transparent exterior) and labels foreground components on
 * the `<= 768 px` working raster so product-detachment checks take milliseconds even for 24-megapixel photos.
 */
function analyzeWorkingPhoto(
  working: BrandMarkRaster,
  smallBoxes: readonly BrandMarkBox[],
): WorkingAnalysis | { readonly plain: false } {
  const { width: w, height: h, rgba: wRgba } = working;
  const wN = w * h;
  const workingSource = { width: w, height: h, data: wRgba };

  let borderTotal = 0, borderTransparent = 0, opaquePx = 0;
  for (let y = 0; y < h; y++) {
    const stepX = (y === 0 || y === h - 1) ? 1 : Math.max(1, w - 1);
    for (let x = 0; x < w; x += stepX) {
      borderTotal++;
      if (wRgba[(y * w + x) * 4 + 3]! < 16) borderTransparent++;
    }
  }
  for (let i = 0; i < wN; i++) if (wRgba[i * 4 + 3]! >= 128) opaquePx++;
  const transparentBackdrop = borderTotal > 0 && borderTransparent >= borderTotal * 0.75 && opaquePx <= wN * 0.92;

  const sweep = transparentBackdrop ? null : estimateStudioSweepField(workingSource);
  const border = transparentBackdrop ? null : cutoutBorderStatistics(workingSource);
  let fallbackRgb: readonly [number, number, number] = border ? [border.mean[0]!, border.mean[1]!, border.mean[2]!] : [255, 255, 255];
  let plain = transparentBackdrop || border !== null || sweep !== null;

  if (!plain) {
    const inMark = (x: number, y: number) => smallBoxes.some(b => x >= b.x - 2 && x < b.x + b.width + 2 && y >= b.y - 2 && y < b.y + b.height + 2);
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let y = 0; y < h; y++) {
      const stepX = (y === 0 || y === h - 1) ? 1 : Math.max(1, w - 1);
      for (let x = 0; x < w; x += stepX) {
        if (inMark(x, y)) continue;
        const p = (y * w + x) * 4;
        if (wRgba[p + 3]! < 250) continue;
        rs.push(wRgba[p]!); gs.push(wRgba[p + 1]!); bs.push(wRgba[p + 2]!);
      }
    }
    if (rs.length >= 16) {
      const med: readonly [number, number, number] = [medianValue(rs), medianValue(gs), medianValue(bs)];
      let inliers = 0, rSum = 0, gSum = 0, bSum = 0, rSq = 0, gSq = 0, bSq = 0;
      for (let k = 0; k < rs.length; k++) {
        const r = rs[k]!, g = gs[k]!, b = bs[k]!;
        if (Math.max(Math.abs(r - med[0]), Math.abs(g - med[1]), Math.abs(b - med[2])) <= 24) {
          inliers++; rSum += r; gSum += g; bSum += b; rSq += r * r; gSq += g * g; bSq += b * b;
        }
      }
      if (inliers >= 16 && inliers / rs.length >= 0.78) {
        const mr = rSum / inliers, mg = gSum / inliers, mb = bSum / inliers;
        const std = Math.sqrt(Math.max(0, rSq / inliers - mr * mr, gSq / inliers - mg * mg, bSq / inliers - mb * mb));
        plain = std <= 12;
        fallbackRgb = [mr, mg, mb];
      }
    }
  }
  if (!plain) return { plain: false };

  const fg = new Uint8Array(wN);
  if (transparentBackdrop) {
    for (let i = 0; i < wN; i++) if (wRgba[i * 4 + 3]! >= 16) fg[i] = 1;
  } else {
    const plainCut = chooseMarketplaceCutout(workingSource, null);
    if (plainCut) for (let i = 0; i < wN; i++) if (plainCut.alpha[i]! >= 32) fg[i] = 1;
    const rawFgThresh = sweep ? Math.max(14, Math.min(18, Math.round(sweep.sweepThreshold + 2))) : 14;
    const sweepBuf = new Float64Array(3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (fg[i]) continue;
      const p = i * 4;
      let br = fallbackRgb[0], bg = fallbackRgb[1], bb = fallbackRgb[2];
      if (sweep) { sampleStudioSweepAt(sweep, x, y, sweepBuf); br = sweepBuf[0]!; bg = sweepBuf[1]!; bb = sweepBuf[2]!; }
      if (Math.max(Math.abs(wRgba[p]! - br), Math.abs(wRgba[p + 1]! - bg), Math.abs(wRgba[p + 2]! - bb)) > rawFgThresh) fg[i] = 1;
    }
  }
  const fgCc = labelComponents(fg, w, h, 8);
  if (fgCc.components.some(c => c.pixels > wN * 0.92)) return { plain: false };
  return {
    plain: true,
    transparentBackdrop,
    sweep,
    fallbackRgb,
    fgCc,
    byId: new Map(fgCc.components.map(c => [c.id, c])),
  };
}

/** Verifies every foreground component overlapping `box` stays strictly contained inside `box` (never touching the product). */
function isBoxDetachedFromProduct(
  analysis: WorkingAnalysis,
  working: BrandMarkRaster,
  source: BrandMarkRaster,
  box: BoxBounds,
): boolean {
  const { width: w, height: h } = working;
  const wx0 = Math.max(0, Math.floor(box.x0 * w / source.width));
  const wy0 = Math.max(0, Math.floor(box.y0 * h / source.height));
  const wx1 = Math.min(w, Math.ceil(box.x1 * w / source.width));
  const wy1 = Math.min(h, Math.ceil(box.y1 * h / source.height));
  // Allow up to 6 working px for cutout alpha feathering and JPEG ringing around the logo itself;
  // any product touching or merging with the logo extends far past this slack.
  const slack = 6;
  const bx0 = Math.max(0, wx0 - slack), by0 = Math.max(0, wy0 - slack);
  const bx1 = Math.min(w, wx1 + slack), by1 = Math.min(h, wy1 + slack);
  const checked = new Set<number>();
  for (let y = wy0; y < wy1; y++) {
    const row = y * w;
    for (let x = wx0; x < wx1; x++) {
      const id = analysis.fgCc.labels[row + x]!;
      if (!id || checked.has(id)) continue;
      checked.add(id);
      const comp = analysis.byId.get(id)!;
      if (comp.box.x < bx0 || comp.box.y < by0 || comp.box.x + comp.box.width > bx1 || comp.box.y + comp.box.height > by1) {
        return false;
      }
    }
  }
  return true;
}

type RingFillPlan =
  | { readonly ok: true; readonly transparent: true; readonly box: BoxBounds }
  | {
    readonly ok: true;
    readonly transparent: false;
    readonly box: BoxBounds;
    readonly mx: number; readonly my: number;
    readonly mr: number; readonly mg: number; readonly mb: number;
    readonly ar: number; readonly br: number;
    readonly ag: number; readonly bg: number;
    readonly ab: number; readonly bb: number;
  }
  | { readonly ok: false };

/**
 * Verifies the 3-px exterior ring around `box` at full resolution and fits a bounded 2D linear plane to the ring so
 * flat grounds and studio gradients fill seamlessly in O(perimeter) time and memory.
 */
function verifyRingAndFitFill(
  source: BrandMarkRaster,
  box: BoxBounds,
  allBoxes: readonly BoxBounds[],
  analysis: WorkingAnalysis,
): RingFillPlan {
  const { width, height, rgba } = source;
  const rx0 = Math.max(0, box.x0 - 3), ry0 = Math.max(0, box.y0 - 3);
  const rx1 = Math.min(width, box.x1 + 3), ry1 = Math.min(height, box.y1 + 3);
  const rw = rx1 - rx0, rh = ry1 - ry0;
  const inAnyBox = (x: number, y: number) => allBoxes.some(b => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1);

  if (analysis.transparentBackdrop) {
    let count = 0;
    for (let y = ry0; y < ry1; y++) {
      const insideY = y >= box.y0 && y < box.y1;
      for (let x = rx0; x < rx1; x++) {
        if (insideY && x >= box.x0 && x < box.x1) { x = box.x1 - 1; continue; }
        if (inAnyBox(x, y)) continue;
        if (rgba[(y * width + x) * 4 + 3]! >= 16) return { ok: false };
        count++;
      }
    }
    return count >= 8 ? { ok: true, transparent: true, box } : { ok: false };
  }

  const { sweep, fallbackRgb } = analysis;
  const maxBgDiff = sweep ? Math.max(20, Math.min(24, Math.round(sweep.sweepThreshold + 8))) : 20;
  const localBg = new Float64Array(3);
  // Per-ROI ring lookup: 0 = not in ring, 1 = in ring (diff <= 12), 2 = in ring (diff > 12).
  const ringFlag = new Uint8Array(rw * rh);
  const ringX: number[] = [], ringY: number[] = [], ringR: number[] = [], ringG: number[] = [], ringB: number[] = [];
  let rSum = 0, gSum = 0, bSum = 0, rSq = 0, gSq = 0, bSq = 0;

  for (let y = ry0; y < ry1; y++) {
    const insideY = y >= box.y0 && y < box.y1;
    for (let x = rx0; x < rx1; x++) {
      if (insideY && x >= box.x0 && x < box.x1) { x = box.x1 - 1; continue; }
      if (inAnyBox(x, y)) continue;
      const p = (y * width + x) * 4;
      if (rgba[p + 3]! < 250) return { ok: false };
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      if (sweep) {
        sampleStudioSweepAt(sweep, Math.min(sweep.width - 1, Math.floor(x * sweep.width / width)),
          Math.min(sweep.height - 1, Math.floor(y * sweep.height / height)), localBg);
      } else {
        localBg[0] = fallbackRgb[0]; localBg[1] = fallbackRgb[1]; localBg[2] = fallbackRgb[2];
      }
      const diff = Math.max(Math.abs(r - localBg[0]!), Math.abs(g - localBg[1]!), Math.abs(b - localBg[2]!));
      if (diff > maxBgDiff) return { ok: false };
      ringFlag[(y - ry0) * rw + (x - rx0)] = diff > 12 ? 2 : 1;
      ringX.push(x); ringY.push(y); ringR.push(r); ringG.push(g); ringB.push(b);
      rSum += r; gSum += g; bSum += b; rSq += r * r; gSq += g * g; bSq += b * b;
    }
  }
  const n = ringX.length;
  if (n < 8) return { ok: false };

  for (let k = 0; k < n; k++) {
    const x = ringX[k]!, y = ringY[k]!, r = ringR[k]!, g = ringG[k]!, b = ringB[k]!;
    const lx = x - rx0, ly = y - ry0;
    if (ringFlag[ly * rw + lx] === 2) {
      let elevated = 0;
      for (let ny = Math.max(0, ly - 2); ny <= Math.min(rh - 1, ly + 2); ny++) {
        for (let nx = Math.max(0, lx - 2); nx <= Math.min(rw - 1, lx + 2); nx++) {
          if (ringFlag[ny * rw + nx] === 2 && ++elevated > 3) return { ok: false };
        }
      }
    }
    // Check right and down neighbors (covers every adjacent pair in the ring once).
    if (lx + 1 < rw && ringFlag[ly * rw + lx + 1]) {
      const np = (y * width + x + 1) * 4;
      if (Math.max(Math.abs(r - rgba[np]!), Math.abs(g - rgba[np + 1]!), Math.abs(b - rgba[np + 2]!)) > 20) return { ok: false };
    }
    if (ly + 1 < rh && ringFlag[(ly + 1) * rw + lx]) {
      const np = ((y + 1) * width + x) * 4;
      if (Math.max(Math.abs(r - rgba[np]!), Math.abs(g - rgba[np + 1]!), Math.abs(b - rgba[np + 2]!)) > 20) return { ok: false };
    }
  }

  const mr = rSum / n, mg = gSum / n, mb = bSum / n;
  const std = Math.sqrt(Math.max(0, rSq / n - mr * mr, gSq / n - mg * mg, bSq / n - mb * mb));
  if (std > 14) return { ok: false };

  let mx = 0, my = 0;
  for (let k = 0; k < n; k++) { mx += ringX[k]!; my += ringY[k]!; }
  mx /= n; my /= n;
  let sxx = 0, sxy = 0, syy = 0, sxr = 0, syr = 0, sxg = 0, syg = 0, sxb = 0, syb = 0;
  for (let k = 0; k < n; k++) {
    const dx = ringX[k]! - mx, dy = ringY[k]! - my;
    const dr = ringR[k]! - mr, dg = ringG[k]! - mg, db = ringB[k]! - mb;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
    sxr += dx * dr; syr += dy * dr; sxg += dx * dg; syg += dy * dg; sxb += dx * db; syb += dy * db;
  }
  const det = sxx * syy - sxy * sxy;
  const fit = (sx: number, sy: number): readonly [number, number] => {
    if (det <= 1e-3) return [0, 0];
    const a = (syy * sx - sxy * sy) / det;
    const b = (-sxy * sx + sxx * sy) / det;
    // Cap slope at 0.25 RGB/px so edge noise never extrapolates across the patch.
    return [Math.max(-0.25, Math.min(0.25, a)), Math.max(-0.25, Math.min(0.25, b))];
  };
  const [ar, br] = fit(sxr, syr);
  const [ag, bg] = fit(sxg, syg);
  const [ab, bb] = fit(sxb, syb);
  return { ok: true, transparent: false, box, mx, my, mr, mg, mb, ar, br, ag, bg, ab, bb };
}

function padBox(box: BrandMarkBox, pad: number, width: number, height: number): BoxBounds {
  return {
    x0: Math.max(0, box.x - pad),
    y0: Math.max(0, box.y - pad),
    x1: Math.min(width, box.x + box.width + pad),
    y1: Math.min(height, box.y + box.height + pad),
  };
}

/** Snaps a box outward to a JPEG block/MCU grid (8 px or 16 px) to absorb DCT/chroma ringing, capped per side. */
function snapBoxToBlockGrid(box: BrandMarkBox, block: number, maxPad: number, width: number, height: number): BoxBounds {
  const x0 = Math.max(0, Math.max(box.x - maxPad, Math.floor((box.x - BASE_MASK_PADDING_PX) / block) * block));
  const y0 = Math.max(0, Math.max(box.y - maxPad, Math.floor((box.y - BASE_MASK_PADDING_PX) / block) * block));
  const x1 = Math.min(width, Math.min(box.x + box.width + maxPad, Math.ceil((box.x + box.width + BASE_MASK_PADDING_PX) / block) * block));
  const y1 = Math.min(height, Math.min(box.y + box.height + maxPad, Math.ceil((box.y + box.height + BASE_MASK_PADDING_PX) / block) * block));
  return { x0, y0, x1, y1 };
}

function applyFillPlans(source: BrandMarkRaster, plans: readonly Extract<RingFillPlan, { readonly ok: true }>[]): Uint8Array {
  const out = source.rgba.slice();
  const { width } = source;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (const plan of plans) {
    const { x0, y0, x1, y1 } = plan.box;
    if (plan.transparent) {
      for (let y = y0; y < y1; y++) {
        out.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
      }
    } else {
      for (let y = y0; y < y1; y++) {
        const dy = y - plan.my;
        for (let x = x0; x < x1; x++) {
          const dx = x - plan.mx;
          const p = (y * width + x) * 4;
          out[p] = clamp(plan.mr + plan.ar * dx + plan.br * dy);
          out[p + 1] = clamp(plan.mg + plan.ag * dx + plan.bg * dy);
          out[p + 2] = clamp(plan.mb + plan.ab * dx + plan.bb * dy);
          out[p + 3] = 255;
        }
      }
    }
  }
  return out;
}

/** Updates only the cleaned corner regions inside a clone of `working` so residual detection avoids full-res scans. */
function updateWorkingForBoxes(working: BrandMarkRaster, cleaned: BrandMarkRaster, boxes: readonly BoxBounds[]): BrandMarkRaster {
  const rgba = working.rgba.slice();
  const { width: w, height: h } = working;
  const { width: sw, height: sh, rgba: src } = cleaned;
  for (const box of boxes) {
    const wx0 = Math.max(0, Math.floor(box.x0 * w / sw));
    const wy0 = Math.max(0, Math.floor(box.y0 * h / sh));
    const wx1 = Math.min(w, Math.ceil(box.x1 * w / sw));
    const wy1 = Math.min(h, Math.ceil(box.y1 * h / sh));
    for (let wy = wy0; wy < wy1; wy++) {
      const sy0 = Math.floor(wy * sh / h), sy1 = Math.max(sy0 + 1, Math.ceil((wy + 1) * sh / h));
      for (let wx = wx0; wx < wx1; wx++) {
        const sx0 = Math.floor(wx * sw / w), sx1 = Math.max(sx0 + 1, Math.ceil((wx + 1) * sw / w));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
          const p = (sy * sw + sx) * 4;
          r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; a += src[p + 3]!; n++;
        }
        const dp = (wy * w + wx) * 4;
        rgba[dp] = Math.round(r / n); rgba[dp + 1] = Math.round(g / n); rgba[dp + 2] = Math.round(b / n); rgba[dp + 3] = Math.round(a / n);
      }
    }
  }
  return { width: w, height: h, rgba };
}

function encodeSameFormat(source: DecodedSource, rgba: Uint8Array): Uint8Array {
  if (source.format === 'png') return encodeOutput(rgba, source.width, source.height, 'png', JPEG_QUALITY).bytes;
  if (source.format === 'jpeg') return encodeOutput(rgba, source.width, source.height, 'jpeg', JPEG_QUALITY).bytes;
  if (source.format === 'webp') return encodeWebpLossless({ width: source.width, height: source.height, data: rgba });
  throw new Error(`Unsupported output format: ${source.format}`);
}

function filterMarkSetByCorner(markSet: BrandMarkSet, corner?: BrandMarkCorner): BrandMarkSet {
  if (!corner) return markSet;
  return { ...markSet, templates: markSet.templates.filter(t => t.corner === corner) };
}

async function cleanPhotoCorners(
  source: DecodedSource,
  working: BrandMarkRaster,
  hits: readonly { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox }[],
  markSet: BrandMarkSet,
  extraTemplates: readonly CornerTemplate[],
): Promise<{ readonly kind: 'removed'; readonly cleanedRgba: Uint8Array } | { readonly kind: 'held'; readonly reason: string }> {
  const analysis = analyzeWorkingPhoto(working, hits.map(h => h.box));
  if (!analysis.plain) {
    return { kind: 'held', reason: 'The corner around the logo is not a plain background.' };
  }
  const refined = hits.map(h => refineFullResBox(source, h.box, working, analysis.transparentBackdrop));
  const plans: Extract<RingFillPlan, { readonly ok: true }>[] = [];
  const chosenBounds: BoxBounds[] = refined.map(b => padBox(b, BASE_MASK_PADDING_PX, source.width, source.height));

  for (let idx = 0; idx < refined.length; idx++) {
    const rawBox = refined[idx]!;
    const candidates: BoxBounds[] = [chosenBounds[idx]!];
    if (source.format === 'jpeg' && !analysis.transparentBackdrop) {
      // When pad=4 hits JPEG ringing, prefer the 16-px chroma MCU boundary first so 4:2:0 cyan/red undershoot
      // does not tint the planar fill; fall back to the 8-px luma block only if 16 px reaches the product.
      const maxJpegPad = Math.min(16, Math.floor(Math.min(rawBox.width, rawBox.height) * 0.4));
      if (maxJpegPad >= 12) candidates.push(snapBoxToBlockGrid(rawBox, 16, maxJpegPad, source.width, source.height));
      if (maxJpegPad >= 8) candidates.push(snapBoxToBlockGrid(rawBox, 8, Math.min(10, maxJpegPad), source.width, source.height));
    }
    let matched: Extract<RingFillPlan, { readonly ok: true }> | null = null;
    let touchedProduct = false;
    for (let c = 0; c < candidates.length; c++) {
      const candidate = candidates[c]!;
      if (!isBoxDetachedFromProduct(analysis, working, source, candidate)) {
        touchedProduct = true;
        if (c === 0) break;
        continue;
      }
      const nextAll = chosenBounds.map((b, i) => (i === idx ? candidate : b));
      const ring = verifyRingAndFitFill(source, candidate, nextAll, analysis);
      if (ring.ok) {
        matched = ring;
        chosenBounds[idx] = candidate;
        break;
      }
    }
    if (!matched) {
      return {
        kind: 'held',
        reason: touchedProduct
          ? 'The logo touches the product or sits on a busy corner.'
          : 'The corner around the logo is not a plain background.',
      };
    }
    plans.push(matched);
  }

  const cleanedRgba = applyFillPlans(source, plans);
  const cleanedWorking = updateWorkingForBoxes(working, { width: source.width, height: source.height, rgba: cleanedRgba }, chosenBounds);
  const residual = await withBrandMarkPhotoScope(cleanedWorking, () => detectMarksOnWorking(cleanedWorking, markSet, extraTemplates));
  if (residual.length > 0) {
    return { kind: 'held', reason: 'Part of the logo remained after cleaning.' };
  }
  return { kind: 'removed', cleanedRgba };
}

export async function unmarkCatalogue(options: UnmarkOptions, say: (line: string) => void = () => undefined): Promise<UnmarkSummary> {
  const { input, out, corner } = options;
  const entries = (await readdir(input, { withFileTypes: true }))
    .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const files = entries.filter(name => SUPPORTED_EXT.has(extname(name).toLowerCase()));
  const leftOut = entries.filter(name => !SUPPORTED_EXT.has(extname(name).toLowerCase()));
  if (files.length === 0) throw new Error(`There is no PNG, JPEG or WebP picture in ${input}.`);
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).some(name => !name.startsWith('.'))) {
    throw new Error(`${out} is not empty. Nothing is ever written over: give a new folder.`);
  }

  let browserDecoder: Promise<BrowserColorDecoder> | undefined;
  const getBrowserDecoder = () => (browserDecoder ??= startBrowserColorDecoder());

  try {
    // Pass 1: decode each photo once to learn shared corner logos (>= 3 distinct products) and cache small thumbnails.
    const learner = files.length >= BRAND_MARK_RULES.minimumWitnesses
      ? createBrandMarkLearner({ maxEdge: null, minimumWitnesses: BRAND_MARK_RULES.minimumWitnesses })
      : null;
    const fingerprints: Uint8Array[] = [];
    const extraCandidates: CornerCandidate[] = [];
    const unreadable = new Map<string, string>();
    const smallCache = new Map<string, BrandMarkRaster>();
    let cachedBytes = 0;
    let learnedIndex = 0;

    for (const file of files) {
      const bytes = await readFile(join(input, file));
      const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
      if (!decoded.ok) {
        unreadable.set(file, 'The file cannot be read as a picture. It may be damaged.');
        continue;
      }
      if (!learner) continue;
      const small = downscaleForBrandMarkLearning(decoded.source);
      if (cachedBytes + small.rgba.byteLength <= SMALL_CACHE_MAX_BYTES) {
        // Detach from full-res buffer when `downscaleForBrandMarkLearning` returned `decoded.source` directly.
        const stored = small.rgba === decoded.source.rgba ? { ...small, rgba: small.rgba.slice() } : small;
        smallCache.set(file, stored);
        cachedBytes += stored.rgba.byteLength;
      }
      learner.add(small);
      fingerprints.push(centerFingerprint(small));
      const minEdge = Math.min(small.width, small.height);
      for (const detached of extractCornerCandidates(small)) {
        if (corner && detached.corner !== corner) continue;
        const { box } = detached;
        const sampled = samplePatch(small, box);
        if (sampled.opaqueShare < 0.2) continue;
        const ix = isRight(detached.corner) ? small.width - box.x - box.width : box.x;
        const iy = isBottom(detached.corner) ? small.height - box.y - box.height : box.y;
        extraCandidates.push({
          photo: learnedIndex,
          corner: detached.corner,
          patch: sampled.patch,
          widthFrac: box.width / small.width,
          heightFrac: box.height / small.height,
          insetXFrac: ix / small.width,
          insetYFrac: iy / small.height,
          widthMinFrac: box.width / minEdge,
          heightMinFrac: box.height / minEdge,
          insetXMinFrac: ix / minEdge,
          insetYMinFrac: iy / minEdge,
        });
      }
      learnedIndex += 1;
    }

    const rawMarkSet = learner ? learner.finish() : { templates: [], photos: files.length - unreadable.size };
    const markSet = filterMarkSetByCorner(rawMarkSet, corner);
    const coveredCorners = new Set(markSet.templates.map(t => t.corner));
    const extraTemplates = learner ? learnExtraCornerTemplates(extraCandidates, fingerprints, coveredCorners, corner) : [];
    const hasSharedMark = markSet.templates.length > 0 || extraTemplates.length > 0;
    if (!hasSharedMark) {
      say(corner
        ? `No shared logo in the ${corner} corner was found on at least 3 photos.`
        : 'No corner logo shared by at least 3 photos was found.');
    }

    // Pass 2: clean photos that carry a shared logo; copy every other valid photo byte for byte without re-decoding.
    const rows: UnmarkPhotoReport[] = [];
    for (const file of files) {
      const readError = unreadable.get(file);
      if (readError) {
        rows.push({ file, action: 'held', hadLogo: false, corners: [], reason: readError });
        say(`held       ${file}: ${readError}`);
        continue;
      }
      const bytes = await readFile(join(input, file));
      if (!hasSharedMark) {
        await writeFile(join(out, file), bytes, { flag: 'wx' });
        rows.push({ file, action: 'unchanged', hadLogo: false, corners: [] });
        say(`unchanged  ${file}`);
        continue;
      }
      let working = smallCache.get(file);
      smallCache.delete(file);
      let decodedSource: DecodedSource | null = null;
      if (!working) {
        const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
        if (!decoded.ok) {
          const reason = 'The file cannot be read as a picture. It may be damaged.';
          rows.push({ file, action: 'held', hadLogo: false, corners: [], reason });
          say(`held       ${file}: ${reason}`);
          continue;
        }
        decodedSource = decoded.source;
        working = downscaleForBrandMarkLearning(decoded.source);
      }

      const hits = await withBrandMarkPhotoScope(working, () => detectMarksOnWorking(working, markSet, extraTemplates));
      if (hits.length === 0) {
        await writeFile(join(out, file), bytes, { flag: 'wx' });
        rows.push({ file, action: 'unchanged', hadLogo: false, corners: [] });
        say(`unchanged  ${file}`);
        continue;
      }

      if (!decodedSource) {
        const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
        if (!decoded.ok) {
          const reason = 'The file cannot be read as a picture. It may be damaged.';
          rows.push({ file, action: 'held', hadLogo: false, corners: [], reason });
          say(`held       ${file}: ${reason}`);
          continue;
        }
        decodedSource = decoded.source;
      }

      const hitCorners = hits.map(h => h.corner);
      const outcome = await cleanPhotoCorners(decodedSource, working, hits, markSet, extraTemplates);
      if (outcome.kind === 'held') {
        rows.push({ file, action: 'held', hadLogo: true, corners: hitCorners, reason: outcome.reason });
        say(`held       ${file}  (${hitCorners.join(', ')}): ${outcome.reason}`);
      } else {
        const encoded = encodeSameFormat(decodedSource, outcome.cleanedRgba);
        await writeFile(join(out, file), encoded, { flag: 'wx' });
        rows.push({ file, action: 'removed', hadLogo: true, corners: hitCorners });
        say(`removed    ${file}  (${hitCorners.join(', ')})`);
      }
    }

    for (const name of leftOut) say(`left out   ${name}: not a PNG, JPEG or WebP.`);

    const hadLogo = rows.filter(r => r.hadLogo).map(r => r.file);
    const removed = rows.filter(r => r.action === 'removed').map(r => r.file);
    const unchanged = rows.filter(r => r.action === 'unchanged').map(r => r.file);
    const held = rows.filter(r => r.action === 'held').map(r => r.file);

    if (hadLogo.length > 0) say(`Photos with a logo (${String(hadLogo.length)}): ${hadLogo.join(', ')}`);
    if (removed.length > 0 && removed.length !== hadLogo.length) say(`Removed (${String(removed.length)}): ${removed.join(', ')}`);
    if (held.length > 0) say(`Held (${String(held.length)}): ${held.join(', ')}`);
    if (unchanged.length > 0) say(`Copied unchanged (${String(unchanged.length)}): ${unchanged.join(', ')}`);
    say(`${String(removed.length + unchanged.length)} of ${String(files.length)} photos are in ${out}.`);

    return {
      total: files.length,
      removed: removed.length,
      unchanged: unchanged.length,
      held: held.length,
      hadLogo,
      leftOut,
      rows,
      out,
    };
  } finally {
    if (browserDecoder) await (await browserDecoder).close();
  }
}
