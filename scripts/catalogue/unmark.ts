/**
 * Removes a corner logo shared by at least three distinct photos in a folder, leaving every other pixel untouched.
 * Photos without the shared logo are copied byte for byte; photos where the corner around the logo is not a plain
 * background (or touches the product) are held instead of guessed. Runs on this device only.
 */
import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

import {
  BRAND_MARK_PATCH,
  BRAND_MARK_RULES,
  downscaleForBrandMarkLearning,
  type BrandMarkBox,
  type BrandMarkCorner,
  type BrandMarkRaster,
} from '@/lib/marketplace/brandMarks';
import { labelComponents } from '@/lib/marketplace/morphology';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder, type DecodedSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { BatchContinueOptions } from './batchContinue';
import { batchDigest, refuseHeldOutPath } from './batchJournal';
import { isPhotoLikeFileName } from './catalogueFolderInput';
import { GONE_REASON, photoFolder, readListedPhoto, withFolderRun } from './folderPhotoFiles';
import { hash } from './identity';

const CORNERS: readonly BrandMarkCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const SUPPORTED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const BASE_PAD = 4, FEATHER_PX = 3, JPEG_QUALITY = 95, SMALL_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const PW = BRAND_MARK_PATCH.width, PH = BRAND_MARK_PATCH.height;
/** Raise when a change to what is learned or cleaned makes earlier results stale. */
const UNMARK_VERSION = 'unmark-v1';
const DAMAGED_REASON = 'The file cannot be read as a picture. It may be damaged.';

export interface UnmarkOptions { readonly input: string; readonly out: string; readonly corner?: BrandMarkCorner; readonly continuing?: BatchContinueOptions }
export interface UnmarkPhotoReport { readonly file: string; readonly action: 'removed' | 'unchanged' | 'held'; readonly hadLogo: boolean; readonly corners: readonly BrandMarkCorner[]; readonly reason?: string }
export interface UnmarkSummary { readonly leftOutPhotos: number; readonly total: number; readonly removed: number; readonly unchanged: number; readonly held: number; readonly hadLogo: readonly string[]; readonly leftOut: readonly string[]; readonly rows: readonly UnmarkPhotoReport[]; readonly out: string }

/** Parses CLI flags for `catalogue:unmark`. Accepts `--in` (or `--input`), `--out`, and optional `--corner`. */
export function parseUnmarkArgs(args: readonly string[]): UnmarkOptions {
  const given = new Map<string, string>(), flat: string[] = [];
  for (const arg of args) {
    if (arg === '--' || arg === '--resume' || arg === '--fresh') continue;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (eq > 0) flat.push(arg.slice(0, eq), arg.slice(eq + 1)); else flat.push(arg);
  }
  for (let i = 0; i < flat.length; i += 2) {
    const key = flat[i]!, value = flat[i + 1];
    if (!['--in', '--input', '--out', '--corner'].includes(key)) throw new Error(`${key} is not an option of catalogue:unmark.`);
    if (value === undefined || value.startsWith('--')) throw new Error(`${key} needs a value.`);
    const canonical = key === '--input' ? '--in' : key;
    if (given.has(canonical)) throw new Error(`${canonical} is given twice.`);
    given.set(canonical, value);
  }
  const input = given.get('--in'), out = given.get('--out'), resume = args.includes('--resume'), fresh = args.includes('--fresh');
  if (resume && fresh) throw new Error('--resume keeps finished photos and --fresh makes them again. Choose one.');
  if (!input || !out) throw new Error('Give --in and --out.');
  const rawCorner = given.get('--corner');
  if (rawCorner !== undefined && !CORNERS.includes(rawCorner as BrandMarkCorner)) throw new Error(`--corner must be one of: ${CORNERS.join(', ')}.`);
  const resolvedIn = resolve(refuseHeldOutPath(input)), resolvedOut = resolve(refuseHeldOutPath(out));
  if (resolvedIn === resolvedOut) throw new Error('--out must be a different folder from --in.');
  return { input: resolvedIn, out: resolvedOut, continuing: { resume, fresh }, ...(rawCorner ? { corner: rawCorner as BrandMarkCorner } : {}) };
}

const isRight = (c: BrandMarkCorner) => c.endsWith('right');
const isBottom = (c: BrandMarkCorner) => c.startsWith('bottom');
const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const dither = (x: number, y: number) => {
  const v = (Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77)) >>> 0;
  return ((Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) >>> 8) & 0xffff) / 65536;
};
function quantile(values: readonly number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
}
const medianValue = (values: readonly number[]) => quantile(values, 0.5);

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
        const p = (y * image.width + x) * 4, a = image.rgba[p + 3]! / 255;
        r += image.rgba[p]! * a + 128 * (1 - a); g += image.rgba[p + 1]! * a + 128 * (1 - a); b += image.rgba[p + 2]! * a + 128 * (1 - a); n++;
      }
      const o = (gy * 16 + gx) * 3;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

function countDistinctProducts(fingerprints: readonly Uint8Array[], indices: readonly number[]): number {
  const n = indices.length, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (let i = 0; i < n; i++) {
    const a = fingerprints[indices[i]!]!;
    for (let j = i + 1; j < n; j++) {
      if (find(i) === find(j)) continue;
      const b = fingerprints[indices[j]!]!;
      let diff = 0;
      for (let k = 0; k < a.length; k++) diff += Math.abs(a[k]! - b[k]!);
      if (diff / a.length < BRAND_MARK_RULES.duplicateDifference) parent[find(j)] = find(i);
    }
  }
  let count = 0;
  for (let i = 0; i < n; i++) if (find(i) === i) count++;
  return count;
}

/** Resamples `box` to `PW × PH` RGBA (compositing alpha over white) and flags cells that stand out from the corner backdrop as ink. */
function samplePatch(image: BrandMarkRaster, box: BrandMarkBox, backdropRgb?: readonly [number, number, number] | null) {
  const patch = new Uint8Array(PW * PH * 4), ink = new Uint8Array(PW * PH);
  let opaqueCells = 0;
  for (let cy = 0; cy < PH; cy++) {
    const iy0 = Math.max(0, Math.floor(box.y + cy * box.height / PH));
    const iy1 = Math.min(image.height, Math.max(iy0 + 1, Math.ceil(box.y + (cy + 1) * box.height / PH)));
    for (let cx = 0; cx < PW; cx++) {
      const ix0 = Math.max(0, Math.floor(box.x + cx * box.width / PW));
      const ix1 = Math.min(image.width, Math.max(ix0 + 1, Math.ceil(box.x + (cx + 1) * box.width / PW)));
      let r = 0, g = 0, b = 0, aSum = 0, n = 0;
      for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) {
        const p = (y * image.width + x) * 4, a = image.rgba[p + 3]! / 255;
        r += image.rgba[p]! * a + 255 * (1 - a); g += image.rgba[p + 1]! * a + 255 * (1 - a); b += image.rgba[p + 2]! * a + 255 * (1 - a);
        aSum += a; n++;
      }
      const mr = Math.round(r / n), mg = Math.round(g / n), mb = Math.round(b / n), cell = cy * PW + cx, o = cell * 4;
      patch[o] = mr; patch[o + 1] = mg; patch[o + 2] = mb; patch[o + 3] = 255;
      const isOpaque = aSum / n >= 0.2;
      if (isOpaque) opaqueCells++;
      if (backdropRgb === null ? isOpaque : !backdropRgb || Math.max(Math.abs(mr - backdropRgb[0]), Math.abs(mg - backdropRgb[1]), Math.abs(mb - backdropRgb[2])) > 14) ink[cell] = 1;
    }
  }
  return { patch, ink, opaqueShare: opaqueCells / (PW * PH) };
}

function patchScore(a: Uint8Array, b: Uint8Array, inkA: Uint8Array, inkB: Uint8Array | null, dx = 0, dy = 0) {
  const x0 = Math.max(0, dx), x1 = Math.min(PW, PW + dx), y0 = Math.max(0, dy), y1 = Math.min(PH, PH + dy);
  const count = (x1 - x0) * (y1 - y0);
  if (count < 16) return { correlation: 0, difference: 255 };
  let meanA = 0, meanB = 0, allDiff = 0, inkDiff = 0, inkCount = 0, k = 0;
  const lumA = new Float64Array(count), lumB = new Float64Array(count);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const ca = y * PW + x, cb = (y - dy) * PW + x - dx, pa = ca * 4, pb = cb * 4;
    const la = 0.299 * a[pa]! + 0.587 * a[pa + 1]! + 0.114 * a[pa + 2]!;
    const lb = 0.299 * b[pb]! + 0.587 * b[pb + 1]! + 0.114 * b[pb + 2]!;
    lumA[k] = la; lumB[k++] = lb; meanA += la; meanB += lb;
    const d = (Math.abs(a[pa]! - b[pb]!) + Math.abs(a[pa + 1]! - b[pb + 1]!) + Math.abs(a[pa + 2]! - b[pb + 2]!)) / 3;
    allDiff += d;
    if (inkA[ca] || (inkB && inkB[cb])) { inkDiff += d; inkCount++; }
  }
  meanA /= count; meanB /= count;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < count; i++) { const da = lumA[i]! - meanA, db = lumB[i]! - meanB; num += da * db; denA += da * da; denB += db * db; }
  const den = Math.sqrt(denA * denB);
  return { correlation: den > 1e-3 ? num / den : 0, difference: inkCount >= Math.max(16, count * 0.08) ? inkDiff / inkCount : allDiff / count };
}

function bestShiftedScore(a: Uint8Array, b: Uint8Array, inkA: Uint8Array, inkB: Uint8Array | null) {
  let best = patchScore(a, b, inkA, inkB, 0, 0);
  if (best.correlation >= 0.92 && best.difference <= 20) return best;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) {
    if (!dx && !dy) continue;
    const next = patchScore(a, b, inkA, inkB, dx, dy);
    if (next.correlation > best.correlation) best = next;
  }
  return best;
}

/**
 * Walks an outer corner edge starting at the corner vertex (`samples[0]`) and keeps the longest smooth plain prefix
 * so a product shadow touching the far end of the corner window never hides a logo sitting on a plain corner.
 */
function measureCornerEdgePrefix(samples: readonly (readonly [number, number, number])[], minPlainLen: number) {
  const n = samples.length;
  if (n < minPlainLen) return { plain: false, med: [255, 255, 255] as [number, number, number], slope: [0, 0, 0] as [number, number, number] };
  const seedN = Math.min(n, Math.max(8, minPlainLen >> 1));
  const seed: [number, number, number] = [0, 1, 2].map(c => medianValue(samples.slice(0, seedN).map(s => s[c]!))) as [number, number, number];
  let end = 0, badRun = 0;
  for (let i = 0; i < n; i++) {
    const cur = samples[i]!, prev = samples[Math.max(0, i - 1)]!;
    const far = Math.max(Math.abs(cur[0] - seed[0]), Math.abs(cur[1] - seed[1]), Math.abs(cur[2] - seed[2]));
    const step = Math.max(Math.abs(cur[0] - prev[0]), Math.abs(cur[1] - prev[1]), Math.abs(cur[2] - prev[2]));
    if (far <= 24 && step <= 12) { end = i + 1; badRun = 0; }
    else if (++badRun >= 3) break;
  }
  if (end < minPlainLen) return { plain: false, med: seed, slope: [0, 0, 0] as [number, number, number] };
  const prefix = samples.slice(0, end);
  const cs = [0, 1, 2].map(c => prefix.map(s => s[c]!));
  const med: [number, number, number] = [medianValue(cs[0]!), medianValue(cs[1]!), medianValue(cs[2]!)];
  if (Math.max(...cs.map(c => quantile(c, 0.85) - quantile(c, 0.15))) > 26) return { plain: false, med, slope: [0, 0, 0] as [number, number, number] };
  let smooth = 0;
  for (let i = 0; i < end; i++) {
    const p0 = prefix[Math.max(0, i - 2)]!, cur = prefix[i]!, p1 = prefix[Math.min(end - 1, i + 2)]!;
    if (Math.max(Math.abs(cur[0] - (p0[0] + p1[0]) * 0.5), Math.abs(cur[1] - (p0[1] + p1[1]) * 0.5), Math.abs(cur[2] - (p0[2] + p1[2]) * 0.5)) <= 10) smooth++;
  }
  if (smooth / end < 0.88) return { plain: false, med, slope: [0, 0, 0] as [number, number, number] };
  const q1 = Math.floor(end * 0.2), q3 = Math.max(q1 + 1, Math.floor(end * 0.8)), span = Math.max(1, q3 - q1);
  const slope = [0, 1, 2].map(c => Math.max(-0.25, Math.min(0.25, (medianValue(cs[c]!.slice(q3)) - medianValue(cs[c]!.slice(0, Math.max(4, q1)))) / span))) as [number, number, number];
  return { plain: true, med, slope };
}

interface DetachedMark { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox; readonly backdropRgb: readonly [number, number, number] | null }

/** Finds detached corner mark candidates on any plain opaque corner (light, mid, dark or sweep) or transparent corner. */
function proposeCornerCandidates(image: BrandMarkRaster, cornerFilter?: BrandMarkCorner): readonly DetachedMark[] {
  const { width, height, rgba } = image;
  const cw = Math.max(24, Math.round(width * BRAND_MARK_RULES.cornerWidth));
  const ch = Math.max(16, Math.round(height * Math.max(BRAND_MARK_RULES.cornerHeight, 0.18)));
  const u = Math.min(width, height), minEdgePrefix = Math.max(12, Math.round(Math.min(cw, ch) * 0.35));
  const out: DetachedMark[] = [];

  for (const corner of cornerFilter ? [cornerFilter] : CORNERS) {
    const wx = isRight(corner) ? width - cw : 0, wy = isBottom(corner) ? height - ch : 0;
    const outerY = isBottom(corner) ? height - 1 : 0, outerX = isRight(corner) ? width - 1 : 0;
    const hSamples: [number, number, number][] = [], vSamples: [number, number, number][] = [];
    let edgeTotal = 0, edgeClear = 0, edgeOpaque = 0;

    // Walk outward from the corner vertex (d = 0 at the vertex) so plain-prefix checks anchor at the corner itself.
    for (let d = 0; d < cw; d++) {
      const x = isRight(corner) ? width - 1 - d : d, p = (outerY * width + x) * 4;
      edgeTotal++;
      if (rgba[p + 3]! < 16) edgeClear++;
      else if (rgba[p + 3]! >= 240) { edgeOpaque++; hSamples.push([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!]); }
    }
    for (let d = 0; d < ch; d++) {
      const y = isBottom(corner) ? height - 1 - d : d, p = (y * width + outerX) * 4;
      edgeTotal++;
      if (rgba[p + 3]! < 16) edgeClear++;
      else if (rgba[p + 3]! >= 240) { edgeOpaque++; vSamples.push([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!]); }
    }

    const mask = new Uint8Array(cw * ch);
    let backdropRgb: readonly [number, number, number] | null = null;
    if (edgeClear >= edgeTotal * 0.9) {
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (rgba[((wy + y) * width + (wx + x)) * 4 + 3]! >= 24) mask[y * cw + x] = 1;
    } else if (edgeOpaque >= edgeTotal * 0.95) {
      const hEdge = measureCornerEdgePrefix(hSamples, Math.min(cw, minEdgePrefix));
      const vEdge = measureCornerEdgePrefix(vSamples, Math.min(ch, minEdgePrefix));
      if (!hEdge.plain || !vEdge.plain) continue;
      if (Math.max(Math.abs(hEdge.med[0] - vEdge.med[0]), Math.abs(hEdge.med[1] - vEdge.med[1]), Math.abs(hEdge.med[2] - vEdge.med[2])) > 26) continue;
      const base: [number, number, number] = [Math.round((hEdge.med[0] + vEdge.med[0]) * 0.5), Math.round((hEdge.med[1] + vEdge.med[1]) * 0.5), Math.round((hEdge.med[2] + vEdge.med[2]) * 0.5)];
      backdropRgb = base;
      for (let y = 0; y < ch; y++) {
        const dy = isBottom(corner) ? ch - 1 - y : y;
        for (let x = 0; x < cw; x++) {
          const dx = isRight(corner) ? cw - 1 - x : x, p = ((wy + y) * width + (wx + x)) * 4;
          const br = base[0] + hEdge.slope[0] * dx + vEdge.slope[0] * dy;
          const bg = base[1] + hEdge.slope[1] * dx + vEdge.slope[1] * dy;
          const bb = base[2] + hEdge.slope[2] * dx + vEdge.slope[2] * dy;
          if (Math.max(Math.abs(rgba[p]! - br), Math.abs(rgba[p + 1]! - bg), Math.abs(rgba[p + 2]! - bb)) > BRAND_MARK_RULES.inkDistance) mask[y * cw + x] = 1;
        }
      }
    } else continue;

    const cc = labelComponents(mask, cw, ch, 8);
    const innerX = isRight(corner) ? 0 : cw - 1, innerY = isBottom(corner) ? 0 : ch - 1;
    const parts = cc.components.filter(comp => {
      if (comp.pixels < 6) return false;
      const b = comp.box;
      return !((b.x <= innerX && b.x + b.width - 1 >= innerX) || (b.y <= innerY && b.y + b.height - 1 >= innerY));
    });
    if (!parts.length) continue;

    // Cluster nearby detached strokes (e.g. separate letters of a bare-text wordmark) and pick the primary mark.
    const linkGap = Math.max(10, Math.round(u * 0.035));
    const parent = Int32Array.from({ length: parts.length }, (_, i) => i);
    const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
    for (let i = 0; i < parts.length; i++) {
      const a = parts[i]!.box;
      for (let j = i + 1; j < parts.length; j++) {
        if (find(i) === find(j)) continue;
        const b = parts[j]!.box;
        if (Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width)) <= linkGap && Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)) <= linkGap) parent[find(j)] = find(i);
      }
    }
    const clusters = new Map<number, { pixels: number; minX: number; minY: number; maxX: number; maxY: number }>();
    parts.forEach((comp, i) => {
      const r = find(i), b = comp.box, cur = clusters.get(r);
      if (!cur) clusters.set(r, { pixels: comp.pixels, minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height });
      else { cur.pixels += comp.pixels; cur.minX = Math.min(cur.minX, b.x); cur.minY = Math.min(cur.minY, b.y); cur.maxX = Math.max(cur.maxX, b.x + b.width); cur.maxY = Math.max(cur.maxY, b.y + b.height); }
    });
    const primary = [...clusters.values()].sort((a, b) => b.pixels - a.pixels)[0]!;
    if (primary.pixels < 18) continue;
    const box: BrandMarkBox = { x: wx + primary.minX, y: wy + primary.minY, width: primary.maxX - primary.minX, height: primary.maxY - primary.minY };
    const ix = isRight(corner) ? width - box.x - box.width : box.x, iy = isBottom(corner) ? height - box.y - box.height : box.y;
    if (box.width >= Math.max(12, Math.round(u * 0.05)) && box.width <= width * 0.34
      && box.height >= Math.max(6, Math.round(u * 0.02)) && box.height <= height * 0.16
      && ix <= width * 0.1 && iy <= height * 0.1 && !(ix === 0 && box.height > ch * 0.85) && !(iy === 0 && box.width > cw * 0.85)) {
      out.push({ corner, box, backdropRgb });
    }
  }
  return out;
}

interface CornerCandidate { readonly photo: number; readonly corner: BrandMarkCorner; readonly patch: Uint8Array; readonly ink: Uint8Array; readonly wf: number; readonly hf: number; readonly ixf: number; readonly iyf: number; readonly wmf: number; readonly hmf: number; readonly ixmf: number; readonly iymf: number }
interface CornerTemplate { readonly corner: BrandMarkCorner; readonly patch: Uint8Array; readonly ink: Uint8Array; readonly anchors: readonly { readonly wf: number; readonly hf: number; readonly ixf: number; readonly iyf: number; readonly useMinEdge: boolean }[] }

function learnCornerTemplates(candidates: readonly CornerCandidate[], fingerprints: readonly Uint8Array[], cornerFilter?: BrandMarkCorner): CornerTemplate[] {
  const eligible = cornerFilter ? candidates.filter(c => c.corner === cornerFilter) : candidates;
  if (eligible.length < BRAND_MARK_RULES.minimumWitnesses) return [];
  const parent = Int32Array.from({ length: eligible.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      if (eligible[i]!.corner !== eligible[j]!.corner || find(i) === find(j)) continue;
      const score = bestShiftedScore(eligible[i]!.patch, eligible[j]!.patch, eligible[i]!.ink, eligible[j]!.ink);
      if (score.correlation >= BRAND_MARK_RULES.learnCorrelation && score.difference <= BRAND_MARK_RULES.learnDifference) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, CornerCandidate[]>();
  eligible.forEach((c, i) => { const list = groups.get(find(i)); if (list) list.push(c); else groups.set(find(i), [c]); });
  const templates: CornerTemplate[] = [];
  for (const members of groups.values()) {
    if (countDistinctProducts(fingerprints, members.map(m => m.photo)) < BRAND_MARK_RULES.minimumWitnesses) continue;
    const patch = new Uint8Array(PW * PH * 4), ink = new Uint8Array(PW * PH);
    for (let p = 0; p < PW * PH; p++) {
      for (let ch = 0; ch < 3; ch++) patch[p * 4 + ch] = Math.round(medianValue(members.map(m => m.patch[p * 4 + ch]!)));
      patch[p * 4 + 3] = 255;
      if (members.reduce((sum, m) => sum + m.ink[p]!, 0) * 2 >= members.length) ink[p] = 1;
    }
    templates.push({
      corner: members[0]!.corner,
      patch,
      ink,
      anchors: [
        { wf: medianValue(members.map(m => m.wf)), hf: medianValue(members.map(m => m.hf)), ixf: medianValue(members.map(m => m.ixf)), iyf: medianValue(members.map(m => m.iyf)), useMinEdge: false },
        { wf: medianValue(members.map(m => m.wmf)), hf: medianValue(members.map(m => m.hmf)), ixf: medianValue(members.map(m => m.ixmf)), iyf: medianValue(members.map(m => m.iymf)), useMinEdge: true },
      ],
    });
  }
  return templates;
}

function detectMarksOnWorking(working: BrandMarkRaster, templates: readonly CornerTemplate[], cornerFilter?: BrandMarkCorner) {
  if (!templates.length) return [];
  const detached = proposeCornerCandidates(working, cornerFilter);
  const corners = [...new Set(templates.map(t => t.corner))], u = Math.min(working.width, working.height);
  const hits: { corner: BrandMarkCorner; box: BrandMarkBox }[] = [];

  for (const corner of corners) {
    const forCorner = templates.filter(t => t.corner === corner);
    let bestBox: BrandMarkBox | null = null, bestCorr = 0;
    for (const cand of detached) {
      if (cand.corner !== corner) continue;
      const sampled = samplePatch(working, cand.box, cand.backdropRgb);
      if (sampled.opaqueShare < 0.2) continue;
      for (const t of forCorner) {
        const s = bestShiftedScore(t.patch, sampled.patch, t.ink, sampled.ink);
        if (s.correlation >= BRAND_MARK_RULES.matchCorrelation && s.difference <= BRAND_MARK_RULES.matchDifference && s.correlation > bestCorr) { bestCorr = s.correlation; bestBox = cand.box; }
      }
    }
    // Probe learned anchor placements so logos on busy corners or touching the product are caught and held.
    if (!bestBox) {
      for (const t of forCorner) for (const a of t.anchors) {
        const bw = Math.round(a.useMinEdge ? u * a.wf : working.width * a.wf), bh = Math.round(a.useMinEdge ? u * a.hf : working.height * a.hf);
        if (bw < 12 || bh < 6 || bw > working.width * 0.4 || bh > working.height * 0.22) continue;
        const baseIx = Math.round(a.useMinEdge ? u * a.ixf : working.width * a.ixf), baseIy = Math.round(a.useMinEdge ? u * a.iyf : working.height * a.iyf);
        const baseX = isRight(corner) ? working.width - baseIx - bw : baseIx, baseY = isBottom(corner) ? working.height - baseIy - bh : baseIy;
        const stepX = Math.max(2, Math.round(bw * 0.04)), stepY = Math.max(2, Math.round(bh * 0.06));
        for (let dy = -2 * stepY; dy <= 2 * stepY; dy += stepY) for (let dx = -2 * stepX; dx <= 2 * stepX; dx += stepX) {
          const x = baseX + dx, y = baseY + dy;
          if (x < 0 || y < 0 || x + bw > working.width || y + bh > working.height) continue;
          const box = { x, y, width: bw, height: bh }, sampled = samplePatch(working, box);
          if (sampled.opaqueShare < 0.2) continue;
          const s = patchScore(t.patch, sampled.patch, t.ink, null, 0, 0);
          if (s.correlation >= BRAND_MARK_RULES.matchCorrelation && s.difference <= BRAND_MARK_RULES.matchDifference && s.correlation > bestCorr) { bestCorr = s.correlation; bestBox = box; }
        }
      }
    }
    if (bestBox) hits.push({ corner, box: bestBox });
  }
  return hits;
}

interface BoxBounds { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
interface LinearPlane { readonly mx: number; readonly my: number; readonly mr: number; readonly mg: number; readonly mb: number; readonly ar: number; readonly br: number; readonly ag: number; readonly bg: number; readonly ab: number; readonly bb: number }
type RingFillPlan = { readonly ok: true; readonly transparent: true; readonly box: BoxBounds } | { readonly ok: true; readonly transparent: false; readonly box: BoxBounds; readonly plane: LinearPlane; readonly grainStd: number } | { readonly ok: false; readonly touchedProduct?: boolean };

function refineFullResBox(source: BrandMarkRaster, smallBox: BrandMarkBox, working: BrandMarkRaster, transparentBackdrop: boolean): BrandMarkBox {
  if (working.width === source.width && working.height === source.height) return smallBox;
  const sx = source.width / working.width, sy = source.height / working.height;
  const mx0 = Math.max(0, Math.floor(smallBox.x * sx)), my0 = Math.max(0, Math.floor(smallBox.y * sy));
  const mapped: BrandMarkBox = { x: mx0, y: my0, width: Math.min(source.width, Math.ceil((smallBox.x + smallBox.width) * sx)) - mx0, height: Math.min(source.height, Math.ceil((smallBox.y + smallBox.height) * sy)) - my0 };
  const margin = Math.max(4, Math.ceil(Math.max(sx, sy)) + 2);
  const rx0 = Math.max(0, mapped.x - margin), ry0 = Math.max(0, mapped.y - margin), rx1 = Math.min(source.width, mapped.x + mapped.width + margin), ry1 = Math.min(source.height, mapped.y + mapped.height + margin);
  const { width, rgba } = source;
  let minX = rx1, minY = ry1, maxX = rx0 - 1, maxY = ry0 - 1;
  if (transparentBackdrop) {
    for (let x = rx0; x < rx1; x++) if (rgba[(ry0 * width + x) * 4 + 3]! >= 16 || rgba[((ry1 - 1) * width + x) * 4 + 3]! >= 16) return mapped;
    for (let y = ry0; y < ry1; y++) if (rgba[(y * width + rx0) * 4 + 3]! >= 16 || rgba[(y * width + (rx1 - 1)) * 4 + 3]! >= 16) return mapped;
    for (let y = ry0 + 1; y < ry1 - 1; y++) for (let x = rx0 + 1; x < rx1 - 1; x++) if (rgba[(y * width + x) * 4 + 3]! >= 24) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  } else {
    const pr: number[] = [], pg: number[] = [], pb: number[] = [];
    const take = (x: number, y: number) => { const p = (y * width + x) * 4; pr.push(rgba[p]!); pg.push(rgba[p + 1]!); pb.push(rgba[p + 2]!); };
    for (let x = rx0; x < rx1; x++) { take(x, ry0); take(x, ry1 - 1); }
    for (let y = ry0 + 1; y < ry1 - 1; y++) { take(rx0, y); take(rx1 - 1, y); }
    const mr = medianValue(pr), mg = medianValue(pg), mb = medianValue(pb);
    let plainCount = 0;
    for (let k = 0; k < pr.length; k++) if (Math.max(Math.abs(pr[k]! - mr), Math.abs(pg[k]! - mg), Math.abs(pb[k]! - mb)) <= BRAND_MARK_RULES.inkDistance) plainCount++;
    if (plainCount < pr.length * 0.9) return mapped;
    for (let y = ry0 + 1; y < ry1 - 1; y++) for (let x = rx0 + 1; x < rx1 - 1; x++) {
      const p = (y * width + x) * 4;
      if (Math.max(Math.abs(rgba[p]! - mr), Math.abs(rgba[p + 1]! - mg), Math.abs(rgba[p + 2]! - mb)) > BRAND_MARK_RULES.inkDistance) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
  }
  const tw = maxX - minX + 1, th = maxY - minY + 1;
  return tw >= mapped.width * 0.5 && th >= mapped.height * 0.5 ? { x: minX, y: minY, width: tw, height: th } : mapped;
}

/** True when the photo's frame border is predominantly transparent (cutout PNG/WebP). */
function isTransparentCutout(working: BrandMarkRaster): boolean {
  const { width: w, height: h, rgba } = working, n = w * h;
  let borderTotal = 0, borderClear = 0, opaque = 0;
  for (let y = 0; y < h; y++) {
    const stepX = (y === 0 || y === h - 1) ? 1 : Math.max(1, w - 1);
    for (let x = 0; x < w; x += stepX) { borderTotal++; if (rgba[(y * w + x) * 4 + 3]! < 16) borderClear++; }
  }
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3]! >= 128) opaque++;
  return borderTotal > 0 && borderClear >= borderTotal * 0.75 && opaque <= n * 0.92;
}

/**
 * Checks in a local neighborhood on `working` that foreground components overlapping `box` stay strictly inside `box`
 * (+6 working px slack) and never merge with the product or a nearby shadow/texture.
 */
function isBoxLocallyDetached(working: BrandMarkRaster, source: BrandMarkRaster, box: BoxBounds, plane: LinearPlane | null): boolean {
  const { width: w, height: h, rgba } = working;
  const wx0 = Math.max(0, Math.floor(box.x0 * w / source.width)), wy0 = Math.max(0, Math.floor(box.y0 * h / source.height));
  const wx1 = Math.min(w, Math.ceil(box.x1 * w / source.width)), wy1 = Math.min(h, Math.ceil(box.y1 * h / source.height));
  const pad = 28, rx0 = Math.max(0, wx0 - pad), ry0 = Math.max(0, wy0 - pad), rx1 = Math.min(w, wx1 + pad), ry1 = Math.min(h, wy1 + pad);
  const rw = rx1 - rx0, rh = ry1 - ry0, fg = new Uint8Array(rw * rh);
  const sx = source.width / w, sy = source.height / h;
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const p = ((ry0 + y) * w + (rx0 + x)) * 4;
    if (!plane) { if (rgba[p + 3]! >= 16) fg[y * rw + x] = 1; }
    else {
      const fx = (rx0 + x + 0.5) * sx, fy = (ry0 + y + 0.5) * sy;
      if (Math.max(Math.abs(rgba[p]! - evalPlane(plane, fx, fy, 0)), Math.abs(rgba[p + 1]! - evalPlane(plane, fx, fy, 1)), Math.abs(rgba[p + 2]! - evalPlane(plane, fx, fy, 2))) > 18) {
        fg[y * rw + x] = 1;
      }
    }
  }
  const cc = labelComponents(fg, rw, rh, 8);
  const byId = new Map(cc.components.map(c => [c.id, c]));
  const slack = 6, lx0 = Math.max(0, wx0 - rx0 - slack), ly0 = Math.max(0, wy0 - ry0 - slack);
  const lx1 = Math.min(rw, wx1 - rx0 + slack), ly1 = Math.min(rh, wy1 - ry0 + slack);
  const checked = new Set<number>();
  for (let y = wy0 - ry0; y < wy1 - ry0; y++) for (let x = wx0 - rx0; x < wx1 - rx0; x++) {
    const id = cc.labels[y * rw + x]!;
    if (!id || checked.has(id)) continue;
    checked.add(id);
    const c = byId.get(id)!.box;
    if (c.x < lx0 || c.y < ly0 || c.x + c.width > lx1 || c.y + c.height > ly1) return false;
  }
  return true;
}

function fitBoundedPlane(xs: readonly number[], ys: readonly number[], rs: readonly number[], gs: readonly number[], bs: readonly number[], maxSlope = 0.25): LinearPlane {
  const n = xs.length;
  let mx = 0, my = 0, mr = 0, mg = 0, mb = 0;
  for (let k = 0; k < n; k++) { mx += xs[k]!; my += ys[k]!; mr += rs[k]!; mg += gs[k]!; mb += bs[k]!; }
  mx /= n; my /= n; mr /= n; mg /= n; mb /= n;
  let sxx = 0, sxy = 0, syy = 0, sxr = 0, syr = 0, sxg = 0, syg = 0, sxb = 0, syb = 0;
  for (let k = 0; k < n; k++) {
    const dx = xs[k]! - mx, dy = ys[k]! - my, dr = rs[k]! - mr, dg = gs[k]! - mg, db = bs[k]! - mb;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxr += dx * dr; syr += dy * dr; sxg += dx * dg; syg += dy * dg; sxb += dx * db; syb += dy * db;
  }
  const det = sxx * syy - sxy * sxy;
  const fit = (sx: number, sy: number): readonly [number, number] => det <= 1e-3 ? [0, 0]
    : [Math.max(-maxSlope, Math.min(maxSlope, (syy * sx - sxy * sy) / det)), Math.max(-maxSlope, Math.min(maxSlope, (-sxy * sx + sxx * sy) / det))];
  const [ar, br] = fit(sxr, syr), [ag, bg] = fit(sxg, syg), [ab, bb] = fit(sxb, syb);
  return { mx, my, mr, mg, mb, ar, br, ag, bg, ab, bb };
}

const evalPlane = (p: LinearPlane, x: number, y: number, c: 0 | 1 | 2) =>
  c === 0 ? p.mr + p.ar * (x - p.mx) + p.br * (y - p.my) : c === 1 ? p.mg + p.ag * (x - p.mx) + p.bg * (y - p.my) : p.mb + p.ab * (x - p.mx) + p.bb * (y - p.my);

/**
 * Verifies the 3-px exterior ring and wider collar around `box` form a genuinely plain backdrop (flat, gradient, or
 * fine studio grain — never scenery, wood planks, fabric weave, or a touching product) and fits an outlier-trimmed plane.
 */
function verifyRingAndFitFill(source: DecodedSource, working: BrandMarkRaster, box: BoxBounds, allBoxes: readonly BoxBounds[], transparentBackdrop: boolean): RingFillPlan {
  const { width, height, rgba } = source;
  const rx0 = Math.max(0, box.x0 - 3), ry0 = Math.max(0, box.y0 - 3), rx1 = Math.min(width, box.x1 + 3), ry1 = Math.min(height, box.y1 + 3);
  const rw = rx1 - rx0, rh = ry1 - ry0;
  const inAnyBox = (x: number, y: number) => allBoxes.some(b => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1);

  if (transparentBackdrop) {
    let count = 0;
    for (let y = ry0; y < ry1; y++) for (let x = rx0; x < rx1; x++) {
      if (y >= box.y0 && y < box.y1 && x >= box.x0 && x < box.x1) { x = box.x1 - 1; continue; }
      if (inAnyBox(x, y)) continue;
      if (rgba[(y * width + x) * 4 + 3]! >= 16) return { ok: false, touchedProduct: true };
      count++;
    }
    if (count < 8) return { ok: false };
    if (!isBoxLocallyDetached(working, source, box, null)) return { ok: false, touchedProduct: true };
    return { ok: true, transparent: true, box };
  }

  const ringFlag = new Uint8Array(rw * rh);
  const ringX: number[] = [], ringY: number[] = [], ringR: number[] = [], ringG: number[] = [], ringB: number[] = [];
  for (let y = ry0; y < ry1; y++) for (let x = rx0; x < rx1; x++) {
    if (y >= box.y0 && y < box.y1 && x >= box.x0 && x < box.x1) { x = box.x1 - 1; continue; }
    if (inAnyBox(x, y)) continue;
    const p = (y * width + x) * 4;
    if (rgba[p + 3]! < 250) return { ok: false };
    ringFlag[(y - ry0) * rw + (x - rx0)] = 1;
    ringX.push(x); ringY.push(y); ringR.push(rgba[p]!); ringG.push(rgba[p + 1]!); ringB.push(rgba[p + 2]!);
  }
  const n = ringX.length;
  if (n < 8) return { ok: false };

  const maxSlope = Math.min(1.0, Math.max(0.25, 240 / Math.min(width, height)));
  const ringPlane = fitBoundedPlane(ringX, ringY, ringR, ringG, ringB, maxSlope);
  let resSq = 0;
  for (let k = 0; k < n; k++) {
    const x = ringX[k]!, y = ringY[k]!, r = ringR[k]!, g = ringG[k]!, b = ringB[k]!;
    const diff = Math.max(Math.abs(r - evalPlane(ringPlane, x, y, 0)), Math.abs(g - evalPlane(ringPlane, x, y, 1)), Math.abs(b - evalPlane(ringPlane, x, y, 2)));
    if (diff > 24) return { ok: false, touchedProduct: diff > 28 };
    if (diff > 15) ringFlag[(y - ry0) * rw + (x - rx0)] = 2;
    resSq += diff * diff;
  }
  if (Math.sqrt(resSq / n) > 6.5) return { ok: false };

  for (let k = 0; k < n; k++) {
    const x = ringX[k]!, y = ringY[k]!, r = ringR[k]!, g = ringG[k]!, b = ringB[k]!, lx = x - rx0, ly = y - ry0;
    if (ringFlag[ly * rw + lx] === 2) {
      let elevated = 0;
      for (let ny = Math.max(0, ly - 2); ny <= Math.min(rh - 1, ly + 2); ny++) for (let nx = Math.max(0, lx - 2); nx <= Math.min(rw - 1, lx + 2); nx++) {
        if (ringFlag[ny * rw + nx] === 2 && ++elevated > 5) return { ok: false };
      }
    }
    if (lx + 1 < rw && ringFlag[ly * rw + lx + 1]) {
      const np = (y * width + x + 1) * 4;
      if (Math.max(Math.abs(r - rgba[np]!), Math.abs(g - rgba[np + 1]!), Math.abs(b - rgba[np + 2]!)) > 24) return { ok: false };
    }
    if (ly + 1 < rh && ringFlag[(ly + 1) * rw + lx]) {
      const np = ((y + 1) * width + x) * 4;
      if (Math.max(Math.abs(r - rgba[np]!), Math.abs(g - rgba[np + 1]!), Math.abs(b - rgba[np + 2]!)) > 24) return { ok: false };
    }
  }

  // Fit on a wider verified-plain outer collar (skipping 2 px on JPEG) with 2.5σ outlier trimming for an untinted match.
  const innerSkip = source.format === 'jpeg' ? 2 : 0, outerSpan = source.format === 'jpeg' ? 12 : 10;
  const cx0 = Math.max(0, box.x0 - outerSpan), cy0 = Math.max(0, box.y0 - outerSpan), cx1 = Math.min(width, box.x1 + outerSpan), cy1 = Math.min(height, box.y1 + outerSpan);
  const ix0 = box.x0 - innerSkip, iy0 = box.y0 - innerSkip, ix1 = box.x1 + innerSkip, iy1 = box.y1 + innerSkip;
  const colX: number[] = [], colY: number[] = [], colR: number[] = [], colG: number[] = [], colB: number[] = [];
  for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
    if (y >= iy0 && y < iy1 && x >= ix0 && x < ix1) { x = Math.min(cx1, ix1) - 1; continue; }
    if (inAnyBox(x, y)) continue;
    const p = (y * width + x) * 4;
    if (rgba[p + 3]! < 250) continue;
    const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
    if (Math.max(Math.abs(r - evalPlane(ringPlane, x, y, 0)), Math.abs(g - evalPlane(ringPlane, x, y, 1)), Math.abs(b - evalPlane(ringPlane, x, y, 2))) <= 18) {
      colX.push(x); colY.push(y); colR.push(r); colG.push(g); colB.push(b);
    }
  }

  const useCollar = colX.length >= 24;
  const fx = useCollar ? colX : ringX, fy = useCollar ? colY : ringY, fr = useCollar ? colR : ringR, fg = useCollar ? colG : ringG, fb = useCollar ? colB : ringB;
  const first = fitBoundedPlane(fx, fy, fr, fg, fb, maxSlope), errs = new Float64Array(fx.length);
  let colResSq = 0;
  for (let k = 0; k < fx.length; k++) {
    const e = Math.max(Math.abs(fr[k]! - evalPlane(first, fx[k]!, fy[k]!, 0)), Math.abs(fg[k]! - evalPlane(first, fx[k]!, fy[k]!, 1)), Math.abs(fb[k]! - evalPlane(first, fx[k]!, fy[k]!, 2)));
    errs[k] = e; colResSq += e * e;
  }
  const grainStd = Math.sqrt(colResSq / fx.length), cutoff = Math.max(4, grainStd * 2.5);
  const tx: number[] = [], ty: number[] = [], tr: number[] = [], tg: number[] = [], tb: number[] = [];
  for (let k = 0; k < fx.length; k++) if (errs[k]! <= cutoff) { tx.push(fx[k]!); ty.push(fy[k]!); tr.push(fr[k]!); tg.push(fg[k]!); tb.push(fb[k]!); }
  const plane = tx.length >= 16 ? fitBoundedPlane(tx, ty, tr, tg, tb, maxSlope) : first;
  if (!isBoxLocallyDetached(working, source, box, plane)) return { ok: false, touchedProduct: true };
  return { ok: true, transparent: false, box, plane, grainStd };
}

/** Picks a verified-plain adjacent donor rectangle, preferring horizontal neighbors first so camera depth-of-field blur matches. */
function findGrainDonor(source: BrandMarkRaster, box: BoxBounds, allBoxes: readonly BoxBounds[], plane: LinearPlane) {
  const { width, height, rgba } = source, bw = box.x1 - box.x0, bh = box.y1 - box.y0, gap = 4;
  const isClean = (r: BoxBounds) => {
    if (r.x0 < 0 || r.y0 < 0 || r.x1 > width || r.y1 > height || r.x1 - r.x0 < 16 || r.y1 - r.y0 < 16) return false;
    if (allBoxes.some(b => r.x0 < b.x1 && r.x1 > b.x0 && r.y0 < b.y1 && r.y1 > b.y0)) return false;
    const stepX = Math.max(1, Math.floor((r.x1 - r.x0) / 48)), stepY = Math.max(1, Math.floor((r.y1 - r.y0) / 24));
    for (let y = r.y0; y < r.y1; y += stepY) for (let x = r.x0; x < r.x1; x += stepX) {
      const p = (y * width + x) * 4;
      if (rgba[p + 3]! < 250) return false;
      if (Math.max(Math.abs(rgba[p]! - evalPlane(plane, x, y, 0)), Math.abs(rgba[p + 1]! - evalPlane(plane, x, y, 1)), Math.abs(rgba[p + 2]! - evalPlane(plane, x, y, 2))) > 18) return false;
    }
    return true;
  };
  for (const frac of [1, 0.6, 0.35]) {
    const w = Math.max(16, Math.round(bw * frac)), h = Math.max(16, Math.round(bh * frac));
    const candidates = [
      { rect: { x0: box.x0 - gap - w, y0: box.y0, x1: box.x0 - gap, y1: box.y1 }, mirrorX: true, mirrorY: false },
      { rect: { x0: box.x1 + gap, y0: box.y0, x1: box.x1 + gap + w, y1: box.y1 }, mirrorX: true, mirrorY: false },
      { rect: { x0: box.x0, y0: box.y0 - gap - h, x1: box.x1, y1: box.y0 - gap }, mirrorX: false, mirrorY: true },
      { rect: { x0: box.x0, y0: box.y1 + gap, x1: box.x1, y1: box.y1 + gap + h }, mirrorX: false, mirrorY: true },
    ];
    for (const c of candidates) if (isClean(c.rect)) return c;
  }
  return null;
}

/** Extracts zero-mean high-pass grain (pixel minus 15×15 local mean via prefix sums, clamped at ±2.5σ). */
function extractHighPassGrain(source: BrandMarkRaster, rect: BoxBounds): Float32Array {
  const dw = rect.x1 - rect.x0, dh = rect.y1 - rect.y0, rad = Math.min(7, Math.floor(Math.min(dw, dh) / 3));
  const raw = new Float32Array(dw * dh * 3), horiz = new Float32Array(dw * dh * 3), grain = new Float32Array(dw * dh * 3);
  const rowSum = new Float64Array((dw + 1) * 3), colSum = new Float64Array((dh + 1) * 3);
  for (let y = 0; y < dh; y++) {
    rowSum.fill(0, 0, 3);
    for (let x = 0; x < dw; x++) {
      const sp = ((rect.y0 + y) * source.width + rect.x0 + x) * 4, dp = (y * dw + x) * 3, ps = (x + 1) * 3;
      for (let c = 0; c < 3; c++) { const v = source.rgba[sp + c]!; raw[dp + c] = v; rowSum[ps + c] = rowSum[x * 3 + c]! + v; }
    }
    for (let x = 0; x < dw; x++) {
      const a = Math.max(0, x - rad), b = Math.min(dw, x + rad + 1), inv = 1 / (b - a), dp = (y * dw + x) * 3;
      for (let c = 0; c < 3; c++) horiz[dp + c] = (rowSum[b * 3 + c]! - rowSum[a * 3 + c]!) * inv;
    }
  }
  let sq = 0;
  for (let x = 0; x < dw; x++) {
    colSum.fill(0, 0, 3);
    for (let y = 0; y < dh; y++) {
      const dp = (y * dw + x) * 3, ps = (y + 1) * 3;
      for (let c = 0; c < 3; c++) colSum[ps + c] = colSum[y * 3 + c]! + horiz[dp + c]!;
    }
    for (let y = 0; y < dh; y++) {
      const a = Math.max(0, y - rad), b = Math.min(dh, y + rad + 1), inv = 1 / (b - a), dp = (y * dw + x) * 3;
      for (let c = 0; c < 3; c++) { const d = raw[dp + c]! - (colSum[b * 3 + c]! - colSum[a * 3 + c]!) * inv; grain[dp + c] = d; sq += d * d; }
    }
  }
  const cap = Math.max(1.5, 2.5 * Math.sqrt(sq / Math.max(1, dw * dh * 3)));
  for (let i = 0; i < grain.length; i++) grain[i] = Math.max(-cap, Math.min(cap, grain[i]!));
  return grain;
}

const reflectIndex = (i: number, len: number) => {
  if (len <= 1) return 0;
  const period = 2 * len, m = ((i % period) + period) % period;
  return m < len ? m : period - 1 - m;
};

function applyFillPlans(source: BrandMarkRaster, plans: readonly Extract<RingFillPlan, { readonly ok: true }>[], allBoxes: readonly BoxBounds[]): Uint8Array {
  const out = source.rgba.slice(), { width, height } = source;
  for (const plan of plans) {
    const { x0, y0, x1, y1 } = plan.box;
    if (plan.transparent) {
      for (let y = y0; y < y1; y++) out.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
      continue;
    }
    const donor = plan.grainStd >= 0.35 ? findGrainDonor(source, plan.box, allBoxes, plan.plane) : null;
    const grain = donor ? extractHighPassGrain(source, donor.rect) : null;
    const dw = donor ? donor.rect.x1 - donor.rect.x0 : 0, dh = donor ? donor.rect.y1 - donor.rect.y0 : 0;
    for (let y = y0; y < y1; y++) {
      const distY = Math.min(y0 > 0 ? y - y0 : FEATHER_PX, y1 < height ? y1 - 1 - y : FEATHER_PX);
      const gy = grain ? (donor!.mirrorY ? reflectIndex(dh - 1 - (y - y0), dh) : reflectIndex(y - y0, dh)) : 0;
      for (let x = x0; x < x1; x++) {
        const distEdge = Math.min(distY, x0 > 0 ? x - x0 : FEATHER_PX, x1 < width ? x1 - 1 - x : FEATHER_PX);
        const p = (y * width + x) * 4;
        let gr = 0, gg = 0, gb = 0;
        if (grain) {
          const gp = (gy * dw + (donor!.mirrorX ? reflectIndex(dw - 1 - (x - x0), dw) : reflectIndex(x - x0, dw))) * 3;
          gr = grain[gp]!; gg = grain[gp + 1]!; gb = grain[gp + 2]!;
        } else { const d = (dither(x, y) - 0.5) * 0.7; gr = d; gg = d; gb = d; }
        const fr = evalPlane(plan.plane, x, y, 0) + gr, fg = evalPlane(plan.plane, x, y, 1) + gg, fb = evalPlane(plan.plane, x, y, 2) + gb;
        if (distEdge < FEATHER_PX) {
          const t = (distEdge + 0.5) / FEATHER_PX, w = t * t * (3 - 2 * t);
          out[p] = clampByte(source.rgba[p]! * (1 - w) + fr * w);
          out[p + 1] = clampByte(source.rgba[p + 1]! * (1 - w) + fg * w);
          out[p + 2] = clampByte(source.rgba[p + 2]! * (1 - w) + fb * w);
        } else { out[p] = clampByte(fr); out[p + 1] = clampByte(fg); out[p + 2] = clampByte(fb); }
        out[p + 3] = 255;
      }
    }
  }
  return out;
}

const padBox = (box: BrandMarkBox, pad: number, width: number, height: number): BoxBounds => ({
  x0: Math.max(0, box.x - pad), y0: Math.max(0, box.y - pad), x1: Math.min(width, box.x + box.width + pad), y1: Math.min(height, box.y + box.height + pad),
});

const snapBoxToBlockGrid = (box: BrandMarkBox, block: number, maxPad: number, width: number, height: number): BoxBounds => ({
  x0: Math.max(0, Math.max(box.x - maxPad, Math.floor((box.x - BASE_PAD) / block) * block)),
  y0: Math.max(0, Math.max(box.y - maxPad, Math.floor((box.y - BASE_PAD) / block) * block)),
  x1: Math.min(width, Math.min(box.x + box.width + maxPad, Math.ceil((box.x + box.width + BASE_PAD) / block) * block)),
  y1: Math.min(height, Math.min(box.y + box.height + maxPad, Math.ceil((box.y + box.height + BASE_PAD) / block) * block)),
});

function updateWorkingForBoxes(working: BrandMarkRaster, cleaned: BrandMarkRaster, boxes: readonly BoxBounds[]): BrandMarkRaster {
  const rgba = working.rgba.slice(), { width: w, height: h } = working, { width: sw, height: sh, rgba: src } = cleaned;
  for (const box of boxes) {
    const wx0 = Math.max(0, Math.floor(box.x0 * w / sw)), wy0 = Math.max(0, Math.floor(box.y0 * h / sh));
    const wx1 = Math.min(w, Math.ceil(box.x1 * w / sw)), wy1 = Math.min(h, Math.ceil(box.y1 * h / sh));
    for (let wy = wy0; wy < wy1; wy++) {
      const sy0 = Math.floor(wy * sh / h), sy1 = Math.max(sy0 + 1, Math.ceil((wy + 1) * sh / h));
      for (let wx = wx0; wx < wx1; wx++) {
        const sx0 = Math.floor(wx * sw / w), sx1 = Math.max(sx0 + 1, Math.ceil((wx + 1) * sw / w));
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
          const p = (sy * sw + sx) * 4; r += src[p]!; g += src[p + 1]!; b += src[p + 2]!; a += src[p + 3]!; n++;
        }
        const dp = (wy * w + wx) * 4;
        rgba[dp] = Math.round(r / n); rgba[dp + 1] = Math.round(g / n); rgba[dp + 2] = Math.round(b / n); rgba[dp + 3] = Math.round(a / n);
      }
    }
  }
  return { width: w, height: h, rgba };
}

function encodeSameFormat(source: DecodedSource, rgba: Uint8Array): Uint8Array {
  if (source.format === 'png' || source.format === 'jpeg') return encodeOutput(rgba, source.width, source.height, source.format, JPEG_QUALITY).bytes;
  if (source.format === 'webp') return encodeWebpLossless({ width: source.width, height: source.height, data: rgba });
  throw new Error(`Unsupported output format: ${source.format}`);
}

function cleanPhotoCorners(source: DecodedSource, working: BrandMarkRaster, hits: readonly { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox }[], templates: readonly CornerTemplate[], cornerFilter?: BrandMarkCorner) {
  const transparentBackdrop = isTransparentCutout(working);
  const refined = hits.map(h => refineFullResBox(source, h.box, working, transparentBackdrop));
  const plans: Extract<RingFillPlan, { readonly ok: true }>[] = [];
  const chosenBounds: BoxBounds[] = refined.map(b => padBox(b, BASE_PAD, source.width, source.height));

  for (let idx = 0; idx < refined.length; idx++) {
    const rawBox = refined[idx]!, candidates: BoxBounds[] = [];
    if (source.format === 'jpeg' && !transparentBackdrop) {
      // Snap to the 16-px 4:2:0 chroma MCU boundary first so red/cyan DCT ringing is enclosed and never tints the collar.
      const maxJpegPad = Math.min(20, Math.floor(Math.min(rawBox.width, rawBox.height) * 0.45));
      if (maxJpegPad >= 12) candidates.push(snapBoxToBlockGrid(rawBox, 16, maxJpegPad, source.width, source.height));
      if (maxJpegPad >= 8) candidates.push(snapBoxToBlockGrid(rawBox, 8, Math.min(12, maxJpegPad), source.width, source.height));
    }
    candidates.push(chosenBounds[idx]!);
    let matched: Extract<RingFillPlan, { readonly ok: true }> | null = null, touchedProduct = false;
    for (const candidate of candidates) {
      const ring = verifyRingAndFitFill(source, working, candidate, chosenBounds.map((b, i) => (i === idx ? candidate : b)), transparentBackdrop);
      if (ring.ok) { matched = ring; chosenBounds[idx] = candidate; break; }
      if (ring.touchedProduct) touchedProduct = true;
    }
    if (!matched) {
      return { kind: 'held' as const, reason: touchedProduct ? 'The logo touches the product or sits on a busy corner.' : 'The corner around the logo is not a plain background.' };
    }
    plans.push(matched);
  }
  const cleanedRgba = applyFillPlans(source, plans, chosenBounds);
  const cleanedWorking = updateWorkingForBoxes(working, { width: source.width, height: source.height, rgba: cleanedRgba }, chosenBounds);
  if (detectMarksOnWorking(cleanedWorking, templates, cornerFilter).length > 0) return { kind: 'held' as const, reason: 'Part of the logo remained after cleaning.' };
  return { kind: 'removed' as const, cleanedRgba };
}

/** What one photo adds to the learning, small enough for its journal row. */
interface CornerFacts { readonly fingerprint: Uint8Array; readonly candidates: readonly Omit<CornerCandidate, 'photo'>[] }
const pack = (facts: CornerFacts): string => deflateRawSync(serialize(facts)).toString('base64');
const unpack = (text: string): CornerFacts => deserialize(inflateRawSync(Buffer.from(text, 'base64'))) as CornerFacts;

function readCornerFacts(small: BrandMarkRaster, corner?: BrandMarkCorner): CornerFacts {
  const candidates: Omit<CornerCandidate, 'photo'>[] = [], minEdge = Math.min(small.width, small.height);
  for (const { corner: c, box, backdropRgb } of proposeCornerCandidates(small, corner)) {
    const sampled = samplePatch(small, box, backdropRgb);
    if (sampled.opaqueShare < 0.2) continue;
    const ix = isRight(c) ? small.width - box.x - box.width : box.x, iy = isBottom(c) ? small.height - box.y - box.height : box.y;
    candidates.push({
      corner: c, patch: sampled.patch, ink: sampled.ink,
      wf: box.width / small.width, hf: box.height / small.height, ixf: ix / small.width, iyf: iy / small.height,
      wmf: box.width / minEdge, hmf: box.height / minEdge, ixmf: ix / minEdge, iymf: iy / minEdge,
    });
  }
  return { fingerprint: centerFingerprint(small), candidates };
}

export async function unmarkCatalogue(options: UnmarkOptions, say: (line: string) => void = () => undefined): Promise<UnmarkSummary> {
  const { continuing, corner, out } = options, input = await photoFolder(options.input);
  const listed = (await readdir(input, { withFileTypes: true })).filter(e => !e.name.startsWith('.')), folders = listed.filter(e => e.isDirectory()).length;
  const entries = listed.filter(e => e.isFile()).map(e => e.name).sort((a, b) => a.localeCompare(b));
  const files = entries.filter(name => SUPPORTED_EXT.has(extname(name).toLowerCase()));
  const leftOut = entries.filter(name => !SUPPORTED_EXT.has(extname(name).toLowerCase()));
  if (!files.length) throw new Error(`There is no PNG, JPEG or WebP picture in ${input}.`);

  let browserDecoder: Promise<BrowserColorDecoder> | undefined;
  const getBrowserDecoder = () => (browserDecoder ??= startBrowserColorDecoder());
  try {
    const rows = await withFolderRun({ tool: 'catalogue-unmark', input, out, settings: { '--corner': corner ?? null }, continuing }, async run => {
      const canLearn = files.length >= BRAND_MARK_RULES.minimumWitnesses;
      const fingerprints: Uint8Array[] = [], candidates: CornerCandidate[] = [], unreadable = new Map<string, string>(), smallCache = new Map<string, { readonly sha256: string; readonly small: BrandMarkRaster }>();
      let cachedBytes = 0;

      for (const file of files) {
        const original = await readListedPhoto(join(input, file));
        if (!original) { unreadable.set(file, GONE_REASON); continue; }
        const sha256 = hash(original);
        // No photo's name holds a slash, so this row never takes the place of the photo's own.
        const { result: facts } = await run.make<string | null>(`corners/${file}`, sha256, { version: UNMARK_VERSION, corner: corner ?? null, canLearn }, async () => {
          const decoded = await decodeSourceSrgb(original, getBrowserDecoder);
          if (!decoded.ok) return { result: null };
          if (!canLearn) return { result: '' };
          const small = downscaleForBrandMarkLearning(decoded.source);
          if (cachedBytes + small.rgba.byteLength <= SMALL_CACHE_MAX_BYTES) {
            const stored = small.rgba === decoded.source.rgba ? { ...small, rgba: small.rgba.slice() } : small;
            smallCache.set(file, { sha256, small: stored }); cachedBytes += stored.rgba.byteLength;
          }
          return { result: pack(readCornerFacts(small, corner)) };
        });
        if (facts === null) unreadable.set(file, DAMAGED_REASON);
        else if (facts) {
          const { candidates: own, fingerprint } = unpack(facts), photo = fingerprints.push(fingerprint) - 1;
          candidates.push(...own.map(one => ({ ...one, photo })));
        }
      }

      const templates = canLearn ? learnCornerTemplates(candidates, fingerprints, corner) : [];
      if (!templates.length) say(corner ? `No shared logo in the ${corner} corner was found on at least 3 photos.` : 'No corner logo shared by at least 3 photos was found.');
      // The logo is learned from the whole folder: one photo more or less can change what is done with every other.
      const logo = batchDigest(templates.map(({ anchors, corner: at, ink, patch }) => ({ anchors, at, ink: hash(ink), patch: hash(patch) })));

      const clean = async (file: string, bytes: Uint8Array, sha256: string): Promise<{ readonly report: UnmarkPhotoReport; readonly bytes?: Uint8Array }> => {
        const damaged = { report: { file, action: 'held', hadLogo: false, corners: [], reason: DAMAGED_REASON } } as const, unchanged = { report: { file, action: 'unchanged', hadLogo: false, corners: [] }, bytes } as const;
        if (!templates.length) return unchanged;
        const cached = smallCache.get(file);
        let working = cached?.sha256 === sha256 ? cached.small : undefined, decodedSource: DecodedSource | null = null;
        smallCache.delete(file);
        if (!working) {
          const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
          if (!decoded.ok) return damaged;
          decodedSource = decoded.source; working = downscaleForBrandMarkLearning(decoded.source);
        }
        const hits = detectMarksOnWorking(working, templates, corner), corners = hits.map(h => h.corner);
        if (!hits.length) return unchanged;
        if (!decodedSource) {
          const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
          if (!decoded.ok) return damaged;
          decodedSource = decoded.source;
        }
        const outcome = cleanPhotoCorners(decodedSource, working, hits, templates, corner);
        if (outcome.kind === 'held') return { report: { file, action: 'held', hadLogo: true, corners, reason: outcome.reason } };
        return { report: { file, action: 'removed', hadLogo: true, corners }, bytes: encodeSameFormat(decodedSource, outcome.cleanedRgba) };
      };

      const reports: UnmarkPhotoReport[] = [];
      for (const file of files) {
        const bytes = unreadable.has(file) ? null : await readListedPhoto(join(input, file)), sha256 = bytes && hash(bytes);
        const { result: row, reused } = await run.make<UnmarkPhotoReport>(file, sha256, { version: UNMARK_VERSION, corner: corner ?? null, logo }, async () => {
          if (!bytes || !sha256) return { result: { file, action: 'held', hadLogo: false, corners: [], reason: unreadable.get(file) ?? GONE_REASON } };
          const made = await clean(file, bytes, sha256);
          return { result: made.report, ...(made.bytes ? { picture: { file, bytes: made.bytes } } : {}) };
        });
        run.answered(file, reused, row.action === 'held' ? row.reason! : null);
        reports.push(row);
        const where = row.corners.length ? `  (${row.corners.join(', ')})` : '';
        say(`${row.action.padEnd(11)}${file}${where}${row.reason ? `: ${row.reason}` : ''}`);
      }
      return reports;
    });

    for (const name of leftOut) say(`left out   ${name}: not a PNG, JPEG or WebP.`);
    if (folders) say(`left out   ${String(folders)} ${folders === 1 ? 'folder' : 'folders'} inside it.`);
    const hadLogo = rows.filter(r => r.hadLogo).map(r => r.file), removed = rows.filter(r => r.action === 'removed').map(r => r.file);
    const unchanged = rows.filter(r => r.action === 'unchanged').map(r => r.file), held = rows.filter(r => r.action === 'held').map(r => r.file);
    if (hadLogo.length) say(`Photos with a logo (${String(hadLogo.length)}): ${hadLogo.join(', ')}`);
    if (removed.length && removed.length !== hadLogo.length) say(`Removed (${String(removed.length)}): ${removed.join(', ')}`);
    if (held.length) say(`Held (${String(held.length)}): ${held.join(', ')}`);
    if (unchanged.length) say(`Copied unchanged (${String(unchanged.length)}): ${unchanged.join(', ')}`);
    const leftOutPhotos = leftOut.filter(isPhotoLikeFileName).length;
    say(`${String(removed.length + unchanged.length)} of ${String(files.length + leftOutPhotos)} photos are in ${out}.`);
    return { leftOutPhotos, total: files.length, removed: removed.length, unchanged: unchanged.length, held: held.length, hadLogo, leftOut, rows, out };
  } finally {
    if (browserDecoder) await (await browserDecoder).close();
  }
}
