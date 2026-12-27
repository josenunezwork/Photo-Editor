import { linearToSrgb, rgbaToHex, srgbToLinear } from '@/lib/color/color';
import { linearRgbOfLab, oklabOf } from '@/lib/color/oklab';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { boxBlurSeparable, fitGuidedField } from '@/lib/pixelOps/scalarFieldFilter';
import { colorName } from '@/lib/shell/colorName';

import {
  buildFaceProtectMask,
  buildFilledDarkMap,
  calmFaceSkin,
  flattenFaceCrops,
  paintByNumbersWorkLimit,
  wideLineStrengthScaled,
} from './paintByNumbersFaces';
import { closedFields, lineEvidence } from './paintByNumbersFields';
import { computePaintByNumbersPdfLayout } from './paintByNumbersPdf';
import { PaintByNumbersCancelledError, PAINT_COLORS_MAX, PAINT_COLORS_MIN, type PaintByNumbersOptions, type PaintByNumbersQuality, type PaintByNumbersSubjectGuide, type FieldNumberPlacement, type PaintPaletteEntry } from './paintByNumbersTypes';

export { paintByNumbersWorkLimit };

export interface OklabImage { readonly width: number; readonly height: number; readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array }
interface LabColor { readonly L: number; readonly a: number; readonly b: number; readonly r: number; readonly g: number; readonly bl: number; readonly hex: string }
interface Region { readonly id: number; colorIndex: number; readonly thingId: number; pixels: number; sumL: number; sumA: number; sumB: number; touchesFrame: boolean; poleX: number; poleY: number; inscribedRadius: number; faceHits: number; subHits: number }
export interface SegmentedPage {
  readonly width: number; readonly height: number; readonly original: OklabImage; readonly smoothed: OklabImage;
  readonly grad: Float32Array; readonly regionMap: Int32Array<ArrayBuffer>; readonly filledMap: Int32Array<ArrayBuffer> | null; readonly distSq: Float32Array;
  readonly protectMask: Uint8Array | null; readonly subjectMask: Uint8Array | null; readonly hasSubject: boolean;
  readonly palette: readonly PaintPaletteEntry[]; readonly numbers: readonly FieldNumberPlacement[];
  readonly referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null; readonly quality: PaintByNumbersQuality;
}

const SRGB_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, Math.min(1, v))) * 255)));
export const oklabDistSq = (l1: number, a1: number, b1: number, l2: number, a2: number, b2: number) => (l1 - l2) ** 2 + ((a1 - a2) * 2.45) ** 2 + ((b1 - b2) * 2.45) ** 2;

function labToColor(L: number, a: number, b: number): LabColor {
  const [lr, lg, lb] = linearRgbOfLab(L, a, b);
  const r = byte(lr); const g = byte(lg); const bl = byte(lb);
  return { L, a, b, r, g, bl, hex: rgbaToHex({ r: r / 255, g: g / 255, b: bl / 255, a: 1 }) };
}

function computeGrad({ width: w, height: h, L, a, b }: OklabImage): Float32Array {
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; grad[i] = Math.sqrt((L[i + 1]! - L[i - 1]!) ** 2 + (L[i + w]! - L[i - w]!) ** 2 + ((a[i + 1]! - a[i - 1]!) ** 2 + (a[i + w]! - a[i - w]!) ** 2 + (b[i + 1]! - b[i - 1]!) ** 2 + (b[i + w]! - b[i - w]!) ** 2) * 5.8); }
  return grad;
}

function smoothOklab({ width: w, height: h, L, a, b }: OklabImage, r: number, eps: number, protect: Uint8Array | null): OklabImage {
  const blur = (s: Float32Array, rad = r) => boxBlurSeparable(s, w, h, rad);
  let gL = blur(blur(L), Math.max(1, r >> 1)); let gA = blur(blur(a), Math.max(1, r >> 1)); let gB = blur(blur(b), Math.max(1, r >> 1));
  if (protect) { const fL = blur(L, 1); const fA = blur(a, 1); const fB = blur(b, 1); for (let i = 0; i < w * h; i += 1) if (protect[i]) { gL[i] = fL[i]!; gA[i] = fA[i]!; gB[i] = fB[i]!; } }
  const step = (guide: Float32Array, src: Float32Array, e: number) => { const { slopes, bases } = fitGuidedField(guide, src, e, blur); const out = new Float32Array(w * h); for (let i = 0; i < w * h; i += 1) out[i] = slopes[i]! * guide[i]! + bases[i]!; return out; };
  for (let i = 0; i < 3; i += 1) { gL = step(gL, L, eps); gA = step(gA, a, eps * 0.22); gB = step(gB, b, eps * 0.22); }
  return { width: w, height: h, L: gL, a: gA, b: gB };
}

function quantize(sampleImg: OklabImage, kT: number, active: Uint8Array | null, sub: Uint8Array | null, labelImg: OklabImage = sampleImg) {
  const { width: w, height: h, L, a, b } = sampleImg;
  const n = w * h; const st = Math.max(1, Math.floor(Math.sqrt(n / 10_000))); const idx: number[] = []; const wt: number[] = [];
  for (let y = st >> 1; y < h; y += st) for (let x = st >> 1; x < w; x += st) { const i = y * w + x; if (!active || active[i]) { idx.push(i); wt.push((1 + ((sub?.[i] ?? 0) >= 128 ? 1.4 : 0)) * (1 + Math.min(2.2, Math.hypot(a[i]!, b[i]!) * 9))); } }
  if (!idx.length) return { labels: new Int32Array(n).fill(-1), palette: [labToColor(1, 0, 0)] };
  const cL = new Float64Array(kT); const cA = new Float64Array(kT); const cB = new Float64Array(kT);
  cL[0] = L[idx[0]!]!; cA[0] = a[idx[0]!]!; cB[0] = b[idx[0]!]!;
  const minD = new Float64Array(idx.length).fill(Infinity); let k = 1;
  for (let c = 1; c < kT; c += 1) {
    let bi = -1; let bv = 0;
    for (let i = 0; i < idx.length; i += 1) { const p = idx[i]!; const d = oklabDistSq(L[p]!, a[p]!, b[p]!, cL[c - 1]!, cA[c - 1]!, cB[c - 1]!); if (d < minD[i]!) minD[i] = d; if (minD[i]! * wt[i]! > bv) { bv = minD[i]! * wt[i]!; bi = i; } }
    if (bi < 0 || minD[bi]! < 0.00004) break;
    const p = idx[bi]!; cL[k] = L[p]!; cA[k] = a[p]!; cB[k] = b[p]!; k += 1;
  }
  const sL = new Float64Array(k); const sA = new Float64Array(k); const sB = new Float64Array(k); const sW = new Float64Array(k);
  for (let it = 0; it < 8; it += 1) {
    sL.fill(0); sA.fill(0); sB.fill(0); sW.fill(0);
    for (let i = 0; i < idx.length; i += 1) { const p = idx[i]!; let bc = 0; let bd = Infinity; for (let c = 0; c < k; c += 1) { const d = oklabDistSq(L[p]!, a[p]!, b[p]!, cL[c]!, cA[c]!, cB[c]!); if (d < bd) { bd = d; bc = c; } } sL[bc]! += L[p]! * wt[i]!; sA[bc]! += a[p]! * wt[i]!; sB[bc]! += b[p]! * wt[i]!; sW[bc]! += wt[i]!; }
    for (let c = 0; c < k; c += 1) if (sW[c]! > 0) { cL[c] = sL[c]! / sW[c]!; cA[c] = sA[c]! / sW[c]!; cB[c] = sB[c]! / sW[c]!; }
  }
  const palette = Array.from({ length: k }, (_, c) => ({ L: cL[c]!, a: cA[c]!, b: cB[c]!, w: sW[c]! })).filter((c) => c.w > 0)
    .sort((u, v) => (Math.hypot(u.a, u.b) < 0.025 ? 0 : 1) - (Math.hypot(v.a, v.b) < 0.025 ? 0 : 1) || v.L - u.L).map((c) => labToColor(c.L, c.a, c.b));
  const labels = new Int32Array(n).fill(-1);
  const { L: lL, a: lA, b: lB } = labelImg;
  for (let i = 0; i < n; i += 1) if (!active || active[i]) { let bc = 0; let bd = Infinity; for (let c = 0; c < palette.length; c += 1) { const pc = palette[c]!; const d = oklabDistSq(lL[i]!, lA[i]!, lB[i]!, pc.L, pc.a, pc.b); if (d < bd) { bd = d; bc = c; } } labels[i] = bc; }
  return { labels, palette };
}

function labelAndPoles(labels: Int32Array, thing: Uint8Array, protect: Uint8Array | null, subMask: Uint8Array | null, { width: w, height: h, L, a, b }: OklabImage, blocked: Int32Array | null = null) {
  const n = w * h; const regionMap = new Int32Array(n).fill(-1); const regions: Region[] = []; const q = new Int32Array(n);
  for (let s = 0; s < n; s += 1) {
    const col = labels[s]!; if (col < 0 || regionMap[s] !== -1) continue;
    const tid = thing[s]!; const id = regions.length; let hd = 0; let tl = 0; q[tl++] = s; regionMap[s] = id;
    let pixels = 0; let sumL = 0; let sumA = 0; let sumB = 0; let faceHits = 0; let subHits = 0; let touchesFrame = false;
    while (hd < tl) {
      const p = q[hd++]!; const x = p % w; const y = (p - x) / w;
      pixels += 1; sumL += L[p]!; sumA += a[p]!; sumB += b[p]!; if (protect?.[p]) faceHits += 1; if (subMask && subMask[p]! >= 128) subHits += 1;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesFrame = true;
      const go = (nb: number) => { if (regionMap[nb] === -1 && labels[nb] === col && thing[nb] === tid) { regionMap[nb] = id; q[tl++] = nb; } };
      if (x > 0) go(p - 1); if (x + 1 < w) go(p + 1); if (y > 0) go(p - w); if (y + 1 < h) go(p + w);
    }
    regions.push({ id, colorIndex: col, thingId: tid, pixels, sumL, sumA, sumB, touchesFrame, poleX: (s % w) + 0.5, poleY: ((s - (s % w)) / w) + 0.5, inscribedRadius: -1, faceHits, subHits });
  }
  const distSq = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = y * w + x; const r = regionMap[i]!; distSq[i] = r < 0 || (blocked && blocked[i]! >= 0) || x === 0 || y === 0 || x === w - 1 || y === h - 1 || regionMap[i - 1] !== r || regionMap[i + 1] !== r || regionMap[i - w] !== r || regionMap[i + w] !== r ? 0 : 1e12; }
  const m = Math.max(w, h); const f = new Float32Array(m); const d = new Float32Array(m); const v = new Int32Array(m); const z = new Float32Array(m + 1);
  const edt = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (let u = 1; u < len; u += 1) { let s = ((f[u]! + u * u) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * (u - v[k]!)); while (k > 0 && s <= z[k]!) { k -= 1; s = ((f[u]! + u * u) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * (u - v[k]!)); } v[++k] = u; z[k] = s; z[k + 1] = 1e20; }
    k = 0; for (let u = 0; u < len; u += 1) { while (z[k + 1]! < u) k += 1; d[u] = (u - v[k]!) ** 2 + f[v[k]!]!; }
  };
  for (let x = 0; x < w; x += 1) { for (let y = 0; y < h; y += 1) f[y] = distSq[y * w + x]!; edt(h); for (let y = 0; y < h; y += 1) distSq[y * w + x] = d[y]!; }
  for (let y = 0; y < h; y += 1) { for (let x = 0; x < w; x += 1) f[x] = distSq[y * w + x]!; edt(w); for (let x = 0; x < w; x += 1) distSq[y * w + x] = d[x]!; }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = y * w + x; const rid = regionMap[i]!; if (rid < 0 || (blocked && blocked[i]! >= 0)) continue; const rad = Math.sqrt(distSq[i]!) + 0.5; if (rad > regions[rid]!.inscribedRadius + 0.01) { regions[rid]!.inscribedRadius = rad; regions[rid]!.poleX = x + 0.5; regions[rid]!.poleY = y + 0.5; } }
  for (const r of regions) if (r.inscribedRadius < 0) r.inscribedRadius = 0.5;
  return { regionMap, regions, distSq };
}

/**
 * Where numbers go: at the widest place of each field, and once more in every other part of it that hangs on by a neck
 * thinner than `neck` and has `room`. On paper such a part looks like a field of its own, and without a number nobody
 * knows its color.
 */
function numberSpots(regionMap: Int32Array, regions: readonly Region[], distSq: Float32Array, w: number, neck: number, room: number) {
  const n = regionMap.length; const seen = new Uint8Array(n); const stack: number[] = [];
  const spots = regions.map(({ colorIndex, inscribedRadius, poleX, poleY }) => ({ colorIndex, x: poleX, y: poleY, radius: inscribedRadius }));
  for (let s = 0; s < n; s += 1) {
    const id = regionMap[s]!; if (seen[s] || id < 0 || distSq[s]! <= neck * neck) continue;
    let widest = s; let holdsPole = false; seen[s] = 1; stack.push(s);
    const pole = Math.floor(regions[id]!.poleY) * w + Math.floor(regions[id]!.poleX);
    while (stack.length) {
      const p = stack.pop()!; if (p === pole) holdsPole = true; if (distSq[p]! > distSq[widest]!) widest = p;
      // Wide places never lie on the rim of the page, so the four neighbors are all inside it.
      for (const q of [p - 1, p + 1, p - w, p + w]) if (!seen[q] && regionMap[q] === id && distSq[q]! > neck * neck) { seen[q] = 1; stack.push(q); }
    }
    const radius = Math.sqrt(distSq[widest]!) + 0.5;
    if (!holdsPole && radius >= room) spots.push({ colorIndex: regions[id]!.colorIndex, x: (widest % w) + 0.5, y: Math.floor(widest / w) + 0.5, radius });
  }
  return spots;
}

function namePalette(palette: readonly LabColor[], shares: readonly number[]): PaintPaletteEntry[] {
  const names = palette.map((c) => colorName(c.hex) || 'Gray'); const groups = new Map<string, number[]>();
  names.forEach((nm, i) => { const g = groups.get(nm) ?? []; g.push(i); groups.set(nm, g); });
  const quals = ['Pale ', 'Light ', 'Soft ', 'Mid ', 'Warm ', 'Rich ', 'Deep ', 'Dark ', 'Very dark '];
  for (const [base, ids] of groups) if (ids.length > 1) {
    const low = base.replace(/^(Very dark|Light|Pale|Soft|Dark|Deep|Mid|Grayish|Warm|Rich)\s+/i, '').toLowerCase();
    const q = ids.length === 2 ? ['Light ', 'Deep '] : quals;
    [...ids].sort((u, v) => palette[v]!.L - palette[u]!.L).forEach((idx, r) => { names[idx] = q[r] ? `${q[r]}${low}` : `${base} ${(r + 1).toString()}`; });
  }
  const seen = new Set<string>();
  return palette.map((c, i) => {
    let label = names[i]!;
    if (seen.has(label)) {
      const low = label.replace(/^(Very dark|Light|Pale|Soft|Dark|Deep|Mid|Grayish|Warm|Rich)\s+/i, '').toLowerCase();
      const alt = quals.map((q) => `${q}${low}`).find((cand) => !seen.has(cand));
      if (alt) label = alt; else for (let k = 2; seen.has(label); k += 1) label = `${names[i]!} ${k.toString()}`;
    }
    seen.add(label);
    return { number: i + 1, hex: c.hex, name: label, areaShare: shares[i] ?? 0 };
  });
}

/** One color for each closed field, so that a rim, a halo or a step of shade never becomes a field to paint. */
function inFlatFields({ width: w, height: h, L, a, b }: OklabImage, smoothed: OklabImage, t: number, pxScale: number): OklabImage {
  const lab = [L, a.map((v) => v * 2.45), b.map((v) => v * 2.45)] as const; const long = Math.max(w, h);
  const near = lineEvidence(lab, w, h, long * 0.0045);
  const wideStrength = pxScale > 1 ? wideLineStrengthScaled(lab, w, h) : lineEvidence(lab, w, h, long * 0.011).strength;
  const fields = closedFields({ strength: near.strength.map((v, i) => v * 0.55 + wideStrength[i]! * 0.45), turn: near.turn }, lab, w, h, { keep: 0.04 - t * 0.024, calmArea: w * h * (0.004 - t * 0.003), calmWidth: long * 0.016 });
  const flat = (plane: Float32Array) => { const sum: number[] = []; const cells: number[] = []; fields.forEach((f, i) => { sum[f] = (sum[f] ?? 0) + plane[i]!; cells[f] = (cells[f] ?? 0) + 1; }); return Float32Array.from(fields, (f) => sum[f]! / cells[f]!); };
  return { width: w, height: h, L: flat(smoothed.L), a: flat(smoothed.a), b: flat(smoothed.b) };
}

export function segmentPaintByNumbers(rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, options: PaintByNumbersOptions, guide: PaintByNumbersSubjectGuide | null, signal?: AbortSignal, onProgress?: (p: number) => void): SegmentedPage {
  const checkAbort = () => { if (signal?.aborted) throw new PaintByNumbersCancelledError(); };
  checkAbort();
  const down = downsamplePixelBuffer({ width: srcW, height: srcH, data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) }, paintByNumbersWorkLimit(srcW, srcH, guide?.faceBoxes));
  const { width: w, height: h, data } = down; const n = w * h; const pxScale = Math.max(1, Math.max(w, h) / 768);
  const L = new Float32Array(n); const a = new Float32Array(n); const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * 4; const al = data[o + 3]! / 255;
    const rb = Math.round(data[o]! * al + 255 * (1 - al)); const gb = Math.round(data[o + 1]! * al + 255 * (1 - al)); const bb = Math.round(data[o + 2]! * al + 255 * (1 - al));
    [L[i], a[i], b[i]] = oklabOf(SRGB_LIN[rb & 255]!, SRGB_LIN[gb & 255]!, SRGB_LIN[bb & 255]!);
  }
  const original: OklabImage = { width: w, height: h, L, a, b }; const origGrad = computeGrad(original);
  // Lightly denoised gradient keeps crisp textured-object boundaries (woven basket, knit shoe) that heavy smoothing blurs.
  const fineGrad = computeGrad({ width: w, height: h, L: boxBlurSeparable(L, w, h, 1), a: boxBlurSeparable(a, w, h, 1), b: boxBlurSeparable(b, w, h, 1) });
  let subjectMask: Uint8Array | null = null; let hasSubject = false;
  if (guide?.subjectAlpha && guide.width > 0 && guide.height > 0) {
    const res = new Uint8Array(n); let fg = 0;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const v = guide.subjectAlpha[Math.min(guide.height - 1, Math.floor((y * guide.height) / h)) * guide.width + Math.min(guide.width - 1, Math.floor((x * guide.width) / w))]!; res[y * w + x] = v; if (v >= 128) fg += 1; }
    if (fg / n >= 0.015 && fg / n <= 0.94) {
      let valid = true;
      if (!guide.userPicked) {
        let gm = 0; for (let i = 0; i < n; i += 4) gm += origGrad[i]!;
        if (gm / Math.max(1, n / 4) >= 0.015) {
          let brd = 0; let aln = 0;
          for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) { const i = y * w + x; if (res[i]! < 128 || (res[i - 1]! >= 128 && res[i + 1]! >= 128 && res[i - w]! >= 128 && res[i + w]! >= 128)) continue; brd += 1; let mg = 0; for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) mg = Math.max(mg, origGrad[(y + dy) * w + x + dx]!); if (mg >= 0.045) aln += 1; }
          if (brd > 0 && aln / brd < 0.52) valid = false;
        }
      }
      if (valid) { subjectMask = res; hasSubject = true; }
    }
  }
  const { protectMask, faceRects } = buildFaceProtectMask(guide?.faceBoxes, subjectMask, w, h);

  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50)); const t = detail / 100;
  const subjectOnly = options.scope === 'subject' && hasSubject && subjectMask !== null;
  const activeMask = subjectOnly && subjectMask ? Uint8Array.from(subjectMask, (v) => (v >= 128 ? 1 : 0)) : null;
  const thingMap = new Uint8Array(n);
  if ((subjectOnly || guide?.userPicked) && subjectMask) for (let i = 0; i < n; i += 1) if (subjectMask[i]! >= 128 && (!activeMask || activeMask[i])) thingMap[i] = 1;

  onProgress?.(0.2); checkAbort();
  const baseSmooth = smoothOklab(original, Math.max(2, Math.round((6 - t * 2.4) * pxScale)), 0.008 * (1.2 - t * 0.45), protectMask);
  checkAbort();
  const baseFlattened = inFlatFields(original, baseSmooth, t, pxScale);
  checkAbort();
  const smoothed = protectMask && faceRects.length ? flattenFaceCrops(original, baseSmooth, baseFlattened, t, protectMask, faceRects) : baseFlattened;
  const grad = computeGrad(smoothed);
  for (let i = 0; i < n; i += 1) grad[i] = Math.max(grad[i]!, fineGrad[i]! * 0.65);
  onProgress?.(0.45); checkAbort();
  const reqColors = Math.max(PAINT_COLORS_MIN, Math.min(PAINT_COLORS_MAX, Math.round(Number.isFinite(options.colorCount) ? options.colorCount : 14)));
  const { labels: labelMap, palette } = quantize(baseFlattened, reqColors, activeMask, subjectMask, smoothed);
  checkAbort();
  const smoothBuf = new Int32Array(n);
  const smoothCnt = new Int32Array(Math.max(1, palette.length));
  const smooth3x3 = (passes: number) => {
    for (let p = 0; p < passes; p += 1) {
      smoothBuf.set(labelMap);
      for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x; const s = labelMap[i]!;
        if (s < 0 || (activeMask && !activeMask[i]) || (labelMap[i - 1] === s && labelMap[i + 1] === s && labelMap[i - w] === s && labelMap[i + w] === s)) continue;
        smoothCnt.fill(0); let best = s; let bc = 0; let tot = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) { const ni = (y + dy) * w + x + dx; const nl = labelMap[ni]!; if (nl >= 0 && thingMap[ni] === thingMap[i]) { const c = smoothCnt[nl]! + 1; smoothCnt[nl] = c; tot += 1; if (c > bc) { bc = c; best = nl; } } }
        if (best !== s && bc * 2 > tot) smoothBuf[i] = best;
      }
      labelMap.set(smoothBuf);
    }
  };
  smooth3x3(t < 0.35 ? 3 : 2);

  const ptPerPx = computePaintByNumbersPdfLayout({ width: w, height: h }, options.paperSize).artRectPt.width / Math.max(1, w);
  const outerPx = Math.max(1, Math.max(w, h) * (0.0032 - t * 0.001));
  const strictRad = Math.max(6.8 * pxScale, (7.2 * 0.74 + Math.max(0.95, Math.min(3.4, outerPx * ptPerPx)) * 0.55 + 1.5) / Math.max(1e-4, ptPerPx));
  const minRad = Math.max(strictRad, (11.8 - t * 5.2) / Math.max(1e-4, ptPerPx));
  const minAreaPx = Math.max(Math.round(22 * pxScale * pxScale), Math.round(n * (0.0046 * 0.095 ** t)));
  const faceMinRad = 2 * pxScale;
  const faceMinArea = Math.round(24 * pxScale * pxScale);
  const strongT = 0.032 - t * 0.01;
  let regionMap = new Int32Array(n).fill(-1); let regions: Region[] = []; let distSq = new Float32Array(n);
  let polesDirty = true; let polesBlocked: Int32Array | null = null;
  const ensurePoles = (blocked: Int32Array | null) => {
    if (!polesDirty && polesBlocked === blocked) return;
    ({ regionMap, regions, distSq } = labelAndPoles(labelMap, thingMap, protectMask, subjectMask, smoothed, blocked));
    polesDirty = false; polesBlocked = blocked;
  };

  const mergePass = (strictOnly: boolean, keepFaceSmall = false, blocked: Int32Array | null = null): boolean => {
    checkAbort();
    ensurePoles(blocked); if (regions.length <= 1) return false;
    const adj = new Map<number, Map<number, { len: number; gradSum: number; strong: number }>>();
    const addE = (u: number, v: number, g: number) => { let m = adj.get(u); if (!m) { m = new Map(); adj.set(u, m); } let e = m.get(v); if (!e) { e = { len: 0, gradSum: 0, strong: 0 }; m.set(v, e); } e.len += 1; e.gradSum += g; if (g >= strongT) e.strong += 1; };
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x; const r = regionMap[i]!; if (r < 0) continue;
      if (x + 1 < w && regionMap[i + 1]! >= 0 && regionMap[i + 1] !== r) { const g = Math.max(grad[i]!, grad[i + 1]!); addE(r, regionMap[i + 1]!, g); addE(regionMap[i + 1]!, r, g); }
      if (y + 1 < h && regionMap[i + w]! >= 0 && regionMap[i + w] !== r) { const g = Math.max(grad[i]!, grad[i + w]!); addE(r, regionMap[i + w]!, g); addE(regionMap[i + w]!, r, g); }
    }
    const par = Int32Array.from({ length: regions.length }, (_, i) => i); const cPx = Float64Array.from(regions, (r) => r.pixels);
    const cL = Float64Array.from(regions, (r) => r.sumL); const cA = Float64Array.from(regions, (r) => r.sumA); const cB = Float64Array.from(regions, (r) => r.sumB);
    const cSub = Float64Array.from(regions, (r) => r.subHits);
    const find = (x: number): number => { let c = x; while (par[c] !== c) c = par[c]!; return c; };
    const join = (ch: number, tg: number) => { par[ch] = tg; cPx[tg]! += cPx[ch]!; cL[tg]! += cL[ch]!; cA[tg]! += cA[ch]!; cB[tg]! += cB[ch]!; cSub[tg]! += cSub[ch]!; };
    const colCnt = !strictOnly ? new Int32Array(Math.max(1, palette.length)) : null;
    let alive = 0; if (colCnt) for (const r of regions) if (r.colorIndex >= 0 && r.colorIndex < colCnt.length) { if (colCnt[r.colorIndex] === 0) alive += 1; colCnt[r.colorIndex]! += 1; }
    let merges = 0; const order = regions.map((_, i) => i).sort((u, v) => regions[u]!.pixels - regions[v]!.pixels);
    const inFace = (r: Region) => Boolean(protectMask && r.faceHits >= r.pixels * 0.6);
    const crossSub = (ru: number, rv: number) => {
      if (!subjectMask || subjectOnly) return false;
      const su = cSub[ru]! / Math.max(1, cPx[ru]!); const sv = cSub[rv]! / Math.max(1, cPx[rv]!);
      return (su >= 0.65 && sv <= 0.35) || (sv >= 0.65 && su <= 0.35);
    };

    // Pass 1: Collapse thin transition/anti-aliasing halo ribbons sandwiched between two contrasting neighbors so no double lines form.
    if (!strictOnly) {
      const haloMaxRad = Math.max(strictRad * 0.92, (8.5 - t * 1.4) * pxScale);
      for (const rid of order) {
        const reg = regions[rid]!; const nb = adj.get(rid);
        if (find(rid) !== rid || !nb || nb.size < 2 || (keepFaceSmall && inFace(reg)) || reg.inscribedRadius > haloMaxRad || reg.pixels > n * 0.04) continue;
        let perim = 0; for (const [, e] of nb) perim += e.len;
        if (perim / Math.sqrt(Math.max(1, reg.pixels)) < 4.3) continue;
        const nbs: Array<{ root: number; len: number; L: number; a: number; b: number }> = []; const seen = new Set<number>();
        for (const [nid, e] of nb) { const rn = find(nid); if (rn === rid || seen.has(rn) || regions[rn]!.thingId !== reg.thingId || cPx[rn]! <= cPx[rid]! * 1.3) continue; seen.add(rn); nbs.push({ root: rn, len: e.len, L: cL[rn]! / cPx[rn]!, a: cA[rn]! / cPx[rn]!, b: cB[rn]! / cPx[rn]! }); }
        if (nbs.length < 2) continue;
        nbs.sort((x, y) => y.len - x.len); const u = nbs[0]!; const v = nbs[1]!;
        if ((u.len + v.len) / Math.max(1, perim) < 0.62) continue;
        const rL = cL[rid]! / cPx[rid]!; const rA = cA[rid]! / cPx[rid]!; const rB = cB[rid]! / cPx[rid]!;
        const dL = v.L - u.L; const dA = (v.a - u.a) * 2.45; const dB = (v.b - u.b) * 2.45;
        const seg2 = dL * dL + dA * dA + dB * dB; if (seg2 < 0.012) continue;
        const pL = rL - u.L; const pA = (rA - u.a) * 2.45; const pB = (rB - u.b) * 2.45;
        const proj = (pL * dL + pA * dA + pB * dB) / seg2;
        if (proj > 0.08 && proj < 0.92) {
          const perp2 = (pL - proj * dL) ** 2 + (pA - proj * dA) ** 2 + (pB - proj * dB) ** 2;
          if (perp2 < seg2 * 0.14) {
            const target = proj <= 0.5 ? u.root : v.root;
            join(rid, target);
            if (colCnt && reg.colorIndex >= 0 && --colCnt[reg.colorIndex]! === 0) alive -= 1;
            merges += 1;
          }
        }
      }
    }

    // Pass 2: Absorb tiny / unreadable regions into their closest neighbor.
    const keepColorMinPx = Math.round(48 * pxScale * pxScale);
    const lenScale = 0.008 / pxScale;
    for (const rid of order) {
      const reg = regions[rid]!; const nb = adj.get(rid); if (find(rid) !== rid || !nb?.size) continue;
      if (strictOnly ? reg.inscribedRadius >= strictRad : reg.pixels >= minAreaPx && reg.inscribedRadius >= minRad) continue;
      if (keepFaceSmall && inFace(reg) && reg.inscribedRadius >= faceMinRad && reg.pixels >= faceMinArea) continue;
      const keepRare = colCnt && alive <= Math.max(PAINT_COLORS_MIN, Math.round(reqColors * 0.85)) && reg.colorIndex >= 0 && colCnt[reg.colorIndex] === 1 && reg.inscribedRadius >= strictRad && reg.pixels >= keepColorMinPx;
      if (keepRare && !(protectMask && !keepFaceSmall && inFace(reg) && reg.inscribedRadius < minRad)) continue;
      let best = -1; let bestSc = Infinity; const rL = cL[rid]! / cPx[rid]!; const rA = cA[rid]! / cPx[rid]!; const rB = cB[rid]! / cPx[rid]!;
      for (const [nid, e] of nb) { const rn = find(nid); if (rn === rid) continue; const sameT = regions[rn]!.thingId === reg.thingId; if (!strictOnly && !sameT && reg.inscribedRadius >= strictRad * 0.92) continue; const sc = (oklabDistSq(rL, rA, rB, cL[rn]! / cPx[rn]!, cA[rn]! / cPx[rn]!, cB[rn]! / cPx[rn]!) * 1.3 + (e.gradSum / e.len) * 0.55) / (1 + Math.min(0.8, e.len * lenScale)) + (sameT ? 0 : 0.6) + (crossSub(rid, rn) ? 0.35 : 0); if (sc < bestSc) { bestSc = sc; best = rn; } }
      if (best >= 0) { join(rid, best); if (colCnt && reg.colorIndex >= 0 && --colCnt[reg.colorIndex]! === 0) alive -= 1; merges += 1; }
    }

    if (!merges) return false;
    for (let i = 0; i < n; i += 1) { const rid = regionMap[i]!; if (rid < 0) continue; const rt = find(rid); if (rt !== rid) { labelMap[i] = regions[rt]!.colorIndex; thingMap[i] = regions[rt]!.thingId; } }
    polesDirty = true;
    return true;
  };

  onProgress?.(0.62);
  const hasFace = protectMask !== null;
  for (let r = 0; r < 8; r += 1) { if (!mergePass(false, hasFace, null)) break; if (r === 0) { smooth3x3(1); polesDirty = true; } }
  let filledMap: Int32Array<ArrayBuffer> | null = null;
  if (protectMask) {
    checkAbort();
    filledMap = buildFilledDarkMap(original, protectMask, faceRects, strictRad, faceMinRad, faceMinArea, t);
    checkAbort();
    for (let r = 0; r < 8; r += 1) if (!mergePass(false, false, filledMap)) break;
    ensurePoles(filledMap);
    if (calmFaceSkin(regionMap, regions, labelMap, thingMap, protectMask, subjectMask, w, h)) polesDirty = true;
  }
  for (let k = 0; k < 10 && mergePass(true, false, filledMap); k += 1) { /* sweep tiny PBN fields */ }
  smooth3x3(1); polesDirty = true;
  if (protectMask) {
    for (let k = 0; k < 4 && mergePass(false, false, filledMap); k += 1) { /* keep face fields >= minRad after 3x3 smooth */ }
  }
  for (let k = 0; k < 4 && mergePass(true, false, filledMap); k += 1) { /* final sweep */ }
  ensurePoles(filledMap);
  if (protectMask && calmFaceSkin(regionMap, regions, labelMap, thingMap, protectMask, subjectMask, w, h)) {
    polesDirty = true; ensurePoles(filledMap);
  }
  checkAbort();

  const used = new Map<number, number>(); let tot = 0; for (const r of regions) { used.set(r.colorIndex, (used.get(r.colorIndex) ?? 0) + r.pixels); tot += r.pixels; }
  const remap = new Int32Array(palette.length).fill(-1); const compact: LabColor[] = []; const shares: number[] = [];
  for (let c = 0; c < palette.length; c += 1) if ((used.get(c) ?? 0) > 0) { remap[c] = compact.length; compact.push(palette[c]!); shares.push(used.get(c)! / Math.max(1, tot)); }
  for (const r of regions) r.colorIndex = remap[r.colorIndex]!;
  const namedPalette = namePalette(compact, shares);
  const numbers: FieldNumberPlacement[] = numberSpots(regionMap, regions, distSq, w, strictRad * 0.6, minRad).map((r) => { const cn = r.colorIndex + 1; const maxF = Math.max(1.8, r.radius - outerPx * 0.55 - 1.2 / Math.max(1e-4, ptPerPx)) / (cn >= 10 ? 0.76 : 0.54); return { colorNumber: cn, x: r.x, y: r.y, radius: r.radius, fontSize: Math.min(maxF, Math.max(5.5 / Math.max(1e-4, ptPerPx), Math.min(minRad * 1.4, maxF))) }; });
  const full = new Uint8Array(n * 4); for (let i = 0; i < n; i += 1) { const isFill = filledMap && filledMap[i]! >= 0; const p = regionMap[i]! >= 0 ? compact[regions[regionMap[i]!]!.colorIndex] : null; full[i * 4] = isFill ? 56 : p ? p.r : 255; full[i * 4 + 1] = isFill ? 56 : p ? p.g : 255; full[i * 4 + 2] = isFill ? 58 : p ? p.bl : 255; full[i * 4 + 3] = 255; }
  const thumb = downsamplePixelBuffer({ width: w, height: h, data: full }, 240); const referenceImage = { width: thumb.width, height: thumb.height, rgba: thumb.data };

  let sL = 0; let sL2 = 0; let cnt = 0; let hf = 0;
  for (let i = 0; i < n; i += 2) if (!activeMask || activeMask[i]) { const lv = L[i]!; sL += lv; sL2 += lv * lv; cnt += 1; if (Math.abs(lv - smoothed.L[i]!) > 0.045) hf += 1; }
  const meanL = sL / Math.max(1, cnt); const stdL = Math.sqrt(Math.max(0, sL2 / Math.max(1, cnt) - meanL * meanL));
  const msg = meanL < 0.16 && stdL < 0.11 ? 'Too dark for clean outlines. Brighten the photo or use the subject alone.'
    : stdL < 0.055 ? 'Very low contrast. Add contrast or draw the subject alone.'
      : hf / Math.max(1, cnt) > 0.42 && !subjectOnly ? 'Busy texture in this photo. Drawing the subject alone gives cleaner lines.'
        // Far fewer colors than asked for: things of nearly one color ran together, as a pale lamp on a pale wall does.
        : regions.length < 3 || compact.length * 2 < reqColors ? 'Few shapes stood out. Raise Detail, or add contrast to the photo first.' : null;
  onProgress?.(0.8);
  return { width: w, height: h, original, smoothed, grad, regionMap, filledMap, distSq, protectMask, subjectMask, hasSubject, palette: namedPalette, numbers, referenceImage, quality: { good: !msg, message: msg, offerSubjectAlone: Boolean(msg && hasSubject && !subjectOnly), regionCount: regions.length } };
}
