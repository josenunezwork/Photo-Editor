import { linearToSrgb, rgbaToHex, srgbToLinear } from '@/lib/color/color';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { boxBlurSeparable, fitGuidedField } from '@/lib/pixelOps/scalarFieldFilter';
import { colorName } from '@/lib/shell/colorName';

import { computeColoringPagePdfLayout } from './coloringPagePdf';
import { ColoringPageCancelledError, PAINT_COLORS_MAX, PAINT_COLORS_MIN, type ColoringPageOptions, type ColoringPageQuality, type ColoringPageSubjectGuide, type FieldNumberPlacement, type PaintPaletteEntry } from './coloringPageTypes';

export interface OklabImage { readonly width: number; readonly height: number; readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array }
interface LabColor { readonly L: number; readonly a: number; readonly b: number; readonly r: number; readonly g: number; readonly bl: number; readonly hex: string }
interface Region { readonly id: number; colorIndex: number; readonly thingId: number; pixels: number; sumL: number; sumA: number; sumB: number; touchesFrame: boolean; poleX: number; poleY: number; inscribedRadius: number; faceHits: number }
export interface SegmentedPage {
  readonly width: number; readonly height: number; readonly original: OklabImage; readonly smoothed: OklabImage;
  readonly grad: Float32Array; readonly regionMap: Int32Array<ArrayBuffer>; readonly distSq: Float32Array;
  readonly protectMask: Uint8Array | null; readonly subjectMask: Uint8Array | null; readonly hasSubject: boolean;
  readonly palette: readonly PaintPaletteEntry[]; readonly numbers: readonly FieldNumberPlacement[];
  readonly referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null; readonly quality: ColoringPageQuality;
}

const SRGB_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
const byte = (v: number) => Math.max(0, Math.min(255, Math.round(linearToSrgb(Math.max(0, Math.min(1, v))) * 255)));
export const oklabDistSq = (l1: number, a1: number, b1: number, l2: number, a2: number, b2: number) => (l1 - l2) ** 2 + ((a1 - a2) * 2.45) ** 2 + ((b1 - b2) * 2.45) ** 2;

function rgbToOklab(rb: number, gb: number, bb: number): [number, number, number] {
  const r = SRGB_LIN[rb & 255]!; const g = SRGB_LIN[gb & 255]!; const b = SRGB_LIN[bb & 255]!;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function labToColor(L: number, a: number, b: number): LabColor {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3; const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3; const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s); const g = byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s); const bl = byte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return { L, a, b, r, g, bl, hex: rgbaToHex({ r: r / 255, g: g / 255, b: bl / 255, a: 1 }) };
}

function computeGrad({ width: w, height: h, L, a, b }: OklabImage): Float32Array {
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; grad[i] = Math.sqrt((L[i + 1]! - L[i - 1]!) ** 2 + (L[i + w]! - L[i - w]!) ** 2 + ((a[i + 1]! - a[i - 1]!) ** 2 + (a[i + w]! - a[i - w]!) ** 2 + (b[i + 1]! - b[i - 1]!) ** 2 + (b[i + w]! - b[i - w]!) ** 2) * 5.8); }
  return grad;
}

function smoothOklab({ width: w, height: h, L, a, b }: OklabImage, r: number, eps: number, protect: Uint8Array | null, keepDark: boolean): OklabImage {
  const blur = (s: Float32Array, rad = r) => boxBlurSeparable(s, w, h, rad);
  let gL = blur(blur(L), Math.max(1, r >> 1)); let gA = blur(blur(a), Math.max(1, r >> 1)); let gB = blur(blur(b), Math.max(1, r >> 1));
  if (protect || keepDark) { const fL = blur(L, 1); const fA = blur(a, 1); const fB = blur(b, 1); for (let i = 0; i < w * h; i += 1) if (protect?.[i] || (keepDark && fL[i]! < 0.3 && gL[i]! - fL[i]! > 0.14)) { gL[i] = fL[i]!; gA[i] = fA[i]!; gB[i] = fB[i]!; } }
  const step = (guide: Float32Array, src: Float32Array, e: number) => { const { slopes, bases } = fitGuidedField(guide, src, e, blur); const out = new Float32Array(w * h); for (let i = 0; i < w * h; i += 1) out[i] = slopes[i]! * guide[i]! + bases[i]!; return out; };
  for (let i = 0; i < 3; i += 1) { gL = step(gL, L, eps); gA = step(gA, a, eps * 0.22); gB = step(gB, b, eps * 0.22); }
  return { width: w, height: h, L: gL, a: gA, b: gB };
}

function quantize({ width: w, height: h, L, a, b }: OklabImage, kT: number, active: Uint8Array | null, sub: Uint8Array | null, distinct: boolean) {
  const n = w * h; const st = Math.max(1, Math.floor(Math.sqrt(n / 10_000))); const idx: number[] = []; const wt: number[] = [];
  for (let y = st >> 1; y < h; y += st) for (let x = st >> 1; x < w; x += st) { const i = y * w + x; if (!active || active[i]) { idx.push(i); wt.push((1 + ((sub?.[i] ?? 0) >= 128 ? 1.4 : 0)) * (1 + Math.min(2.2, Math.hypot(a[i]!, b[i]!) * 9))); } }
  if (!idx.length) return { labels: new Int32Array(n).fill(-1), palette: [labToColor(1, 0, 0)] };
  const cL = new Float64Array(kT); const cA = new Float64Array(kT); const cB = new Float64Array(kT);
  cL[0] = L[idx[0]!]!; cA[0] = a[idx[0]!]!; cB[0] = b[idx[0]!]!;
  const minD = new Float64Array(idx.length).fill(Infinity); let k = 1;
  for (let c = 1; c < kT; c += 1) {
    let bi = -1; let bv = 0;
    for (let i = 0; i < idx.length; i += 1) { const p = idx[i]!; const d = oklabDistSq(L[p]!, a[p]!, b[p]!, cL[c - 1]!, cA[c - 1]!, cB[c - 1]!); if (d < minD[i]!) minD[i] = d; if (minD[i]! * wt[i]! > bv) { bv = minD[i]! * wt[i]!; bi = i; } }
    if (bi < 0 || minD[bi]! < (distinct ? 0.00004 : 0.00012)) break;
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
  for (let i = 0; i < n; i += 1) if (!active || active[i]) { let bc = 0; let bd = Infinity; for (let c = 0; c < palette.length; c += 1) { const pc = palette[c]!; const d = oklabDistSq(L[i]!, a[i]!, b[i]!, pc.L, pc.a, pc.b); if (d < bd) { bd = d; bc = c; } } labels[i] = bc; }
  return { labels, palette };
}

function labelAndPoles(labels: Int32Array, thing: Uint8Array, protect: Uint8Array | null, { width: w, height: h, L, a, b }: OklabImage) {
  const n = w * h; const regionMap = new Int32Array(n).fill(-1); const regions: Region[] = []; const q = new Int32Array(n);
  for (let s = 0; s < n; s += 1) {
    const col = labels[s]!; if (col < 0 || regionMap[s] !== -1) continue;
    const tid = thing[s]!; const id = regions.length; let hd = 0; let tl = 0; q[tl++] = s; regionMap[s] = id;
    let pixels = 0; let sumL = 0; let sumA = 0; let sumB = 0; let faceHits = 0; let touchesFrame = false;
    while (hd < tl) {
      const p = q[hd++]!; const x = p % w; const y = (p - x) / w;
      pixels += 1; sumL += L[p]!; sumA += a[p]!; sumB += b[p]!; if (protect?.[p]) faceHits += 1; if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesFrame = true;
      const go = (nb: number) => { if (regionMap[nb] === -1 && labels[nb] === col && thing[nb] === tid) { regionMap[nb] = id; q[tl++] = nb; } };
      if (x > 0) go(p - 1); if (x + 1 < w) go(p + 1); if (y > 0) go(p - w); if (y + 1 < h) go(p + w);
    }
    regions.push({ id, colorIndex: col, thingId: tid, pixels, sumL, sumA, sumB, touchesFrame, poleX: (s % w) + 0.5, poleY: ((s - (s % w)) / w) + 0.5, inscribedRadius: -1, faceHits });
  }
  const distSq = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = y * w + x; const r = regionMap[i]!; distSq[i] = r < 0 || x === 0 || y === 0 || x === w - 1 || y === h - 1 || regionMap[i - 1] !== r || regionMap[i + 1] !== r || regionMap[i - w] !== r || regionMap[i + w] !== r ? 0 : 1e12; }
  const m = Math.max(w, h); const f = new Float32Array(m); const d = new Float32Array(m); const v = new Int32Array(m); const z = new Float32Array(m + 1);
  const edt = (len: number) => {
    let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (let u = 1; u < len; u += 1) { let s = ((f[u]! + u * u) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * (u - v[k]!)); while (k > 0 && s <= z[k]!) { k -= 1; s = ((f[u]! + u * u) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * (u - v[k]!)); } v[++k] = u; z[k] = s; z[k + 1] = 1e20; }
    k = 0; for (let u = 0; u < len; u += 1) { while (z[k + 1]! < u) k += 1; d[u] = (u - v[k]!) ** 2 + f[v[k]!]!; }
  };
  for (let x = 0; x < w; x += 1) { for (let y = 0; y < h; y += 1) f[y] = distSq[y * w + x]!; edt(h); for (let y = 0; y < h; y += 1) distSq[y * w + x] = d[y]!; }
  for (let y = 0; y < h; y += 1) { for (let x = 0; x < w; x += 1) f[x] = distSq[y * w + x]!; edt(w); for (let x = 0; x < w; x += 1) distSq[y * w + x] = d[x]!; }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const rid = regionMap[y * w + x]!; if (rid < 0) continue; const rad = Math.sqrt(distSq[y * w + x]!) + 0.5; if (rad > regions[rid]!.inscribedRadius + 0.01) { regions[rid]!.inscribedRadius = rad; regions[rid]!.poleX = x + 0.5; regions[rid]!.poleY = y + 0.5; } }
  for (const r of regions) if (r.inscribedRadius < 0) r.inscribedRadius = 0.5;
  return { regionMap, regions, distSq };
}

function namePalette(palette: readonly LabColor[], shares: readonly number[]): PaintPaletteEntry[] {
  const names = palette.map((c) => colorName(c.hex) || 'Gray'); const groups = new Map<string, number[]>();
  names.forEach((nm, i) => { const g = groups.get(nm) ?? []; g.push(i); groups.set(nm, g); });
  for (const [base, ids] of groups) if (ids.length > 1) {
    const low = base.replace(/^(Light|Pale|Soft|Dark|Deep|Mid|Grayish)\s+/i, '').toLowerCase();
    const q = ids.length === 2 ? ['Light ', 'Deep '] : ['Pale ', 'Light ', 'Mid ', 'Deep ', 'Dark ', 'Rich ', 'Soft ', 'Warm '];
    [...ids].sort((u, v) => palette[v]!.L - palette[u]!.L).forEach((idx, r) => { names[idx] = q[r] ? `${q[r]}${low}` : `${base} ${(r + 1).toString()}`; });
  }
  const seen = new Set<string>();
  return palette.map((c, i) => { let label = names[i]!; for (let k = 2; seen.has(label); k += 1) label = `${names[i]!} ${k.toString()}`; seen.add(label); return { number: i + 1, hex: c.hex, name: label, areaShare: shares[i] ?? 0 }; });
}

export function segmentColoringPage(rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, options: ColoringPageOptions, guide: ColoringPageSubjectGuide | null, signal?: AbortSignal, onProgress?: (p: number) => void): SegmentedPage {
  if (signal?.aborted) throw new ColoringPageCancelledError();
  const down = downsamplePixelBuffer({ width: srcW, height: srcH, data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) }, 768);
  const { width: w, height: h, data } = down; const n = w * h;
  const L = new Float32Array(n); const a = new Float32Array(n); const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const o = i * 4; const al = data[o + 3]! / 255; [L[i], a[i], b[i]] = rgbToOklab(Math.round(data[o]! * al + 255 * (1 - al)), Math.round(data[o + 1]! * al + 255 * (1 - al)), Math.round(data[o + 2]! * al + 255 * (1 - al))); }
  const original: OklabImage = { width: w, height: h, L, a, b }; const origGrad = computeGrad(original);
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
  const protectMask = guide?.faceBoxes?.length ? new Uint8Array(n) : null;
  if (protectMask && guide?.faceBoxes) for (const bx of guide.faceBoxes) for (let y = Math.max(0, Math.floor(bx.y * h)); y <= Math.min(h - 1, Math.ceil((bx.y + bx.height) * h)); y += 1) for (let x = Math.max(0, Math.floor(bx.x * w)); x <= Math.min(w - 1, Math.ceil((bx.x + bx.width) * w)); x += 1) protectMask[y * w + x] = 1;

  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50)); const t = detail / 100;
  const subjectOnly = options.scope === 'subject' && hasSubject && subjectMask !== null;
  const activeMask = subjectOnly && subjectMask ? Uint8Array.from(subjectMask, (v) => (v >= 128 ? 1 : 0)) : null;
  const thingMap = new Uint8Array(n);
  if ((subjectOnly || guide?.userPicked) && subjectMask) for (let i = 0; i < n; i += 1) if (subjectMask[i]! >= 128 && (!activeMask || activeMask[i])) thingMap[i] = 1;

  onProgress?.(0.2);
  const smoothed = smoothOklab(original, Math.max(2, Math.round((options.kind === 'coloring' ? 5 : 6) - t * 2.4)), (options.kind === 'coloring' ? 0.0055 : 0.008) * (1.2 - t * 0.45), protectMask, options.kind === 'coloring');
  const grad = computeGrad(smoothed); onProgress?.(0.45);
  const reqColors = options.kind === 'paint-by-numbers' ? Math.max(PAINT_COLORS_MIN, Math.min(PAINT_COLORS_MAX, Math.round(Number.isFinite(options.colorCount) ? options.colorCount : 14))) : Math.round(12 + t * 12);
  const { labels: rawLabels, palette } = quantize(smoothed, reqColors, activeMask, subjectMask, options.kind === 'paint-by-numbers');
  const labelMap = rawLabels;
  const smooth3x3 = (passes: number) => {
    const tmp = new Int32Array(n); const cnt = new Map<number, number>();
    for (let p = 0; p < passes; p += 1) {
      tmp.set(labelMap);
      for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x; const s = labelMap[i]!;
        if (s < 0 || (activeMask && !activeMask[i]) || (labelMap[i - 1] === s && labelMap[i + 1] === s && labelMap[i - w] === s && labelMap[i + w] === s)) continue;
        cnt.clear(); let best = s; let bc = 0; let tot = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) { const ni = (y + dy) * w + x + dx; const nl = labelMap[ni]!; if (nl >= 0 && thingMap[ni] === thingMap[i]) { const c = (cnt.get(nl) ?? 0) + 1; cnt.set(nl, c); tot += 1; if (c > bc) { bc = c; best = nl; } } }
        if (best !== s && bc * 2 > tot) tmp[i] = best;
      }
      labelMap.set(tmp);
    }
  };
  smooth3x3(options.kind === 'paint-by-numbers' ? (t < 0.35 ? 3 : 2) : (t < 0.35 ? 2 : 1));

  const ptPerPx = computeColoringPagePdfLayout({ kind: 'paint-by-numbers', width: w, height: h }, options.paperSize).artRectPt.width / Math.max(1, w);
  const outerPx = Math.max(1, Math.max(w, h) * (0.0032 - t * 0.001));
  const strictRad = Math.max(6.8, (7.2 * 0.74 + Math.max(0.95, Math.min(3.4, outerPx * ptPerPx)) * 0.55 + 1.5) / Math.max(1e-4, ptPerPx));
  const minRad = options.kind === 'paint-by-numbers' ? Math.max(strictRad, (11.8 - t * 5.2) / Math.max(1e-4, ptPerPx)) : 3.4 - t * 2.1;
  const minAreaPx = Math.max(22, Math.round(n * (options.kind === 'coloring' ? 0.006 * 0.08 ** t : 0.0046 * 0.095 ** t)));
  const strongT = options.kind === 'coloring' ? 0.068 - t * 0.018 : 0.032 - t * 0.01;
  let regionMap = new Int32Array(n).fill(-1); let regions: Region[] = []; let distSq = new Float32Array(n);

  const mergePass = (strictOnly: boolean): boolean => {
    ({ regionMap, regions, distSq } = labelAndPoles(labelMap, thingMap, protectMask, smoothed)); if (regions.length <= 1) return false;
    const adj = new Map<number, Map<number, { len: number; gradSum: number; strong: number }>>();
    const addE = (u: number, v: number, g: number) => { let m = adj.get(u); if (!m) { m = new Map(); adj.set(u, m); } let e = m.get(v); if (!e) { e = { len: 0, gradSum: 0, strong: 0 }; m.set(v, e); } e.len += 1; e.gradSum += g; if (g >= strongT) e.strong += 1; };
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x; const r = regionMap[i]!; if (r < 0) continue;
      if (x + 1 < w && regionMap[i + 1]! >= 0 && regionMap[i + 1] !== r) { const g = Math.max(grad[i]!, grad[i + 1]!); addE(r, regionMap[i + 1]!, g); addE(regionMap[i + 1]!, r, g); }
      if (y + 1 < h && regionMap[i + w]! >= 0 && regionMap[i + w] !== r) { const g = Math.max(grad[i]!, grad[i + w]!); addE(r, regionMap[i + w]!, g); addE(regionMap[i + w]!, r, g); }
    }
    const par = Int32Array.from({ length: regions.length }, (_, i) => i); const cPx = Float64Array.from(regions, (r) => r.pixels);
    const cL = Float64Array.from(regions, (r) => r.sumL); const cA = Float64Array.from(regions, (r) => r.sumA); const cB = Float64Array.from(regions, (r) => r.sumB);
    const find = (x: number): number => { let c = x; while (par[c] !== c) c = par[c]!; return c; };
    const join = (ch: number, tg: number) => { par[ch] = tg; cPx[tg]! += cPx[ch]!; cL[tg]! += cL[ch]!; cA[tg]! += cA[ch]!; cB[tg]! += cB[ch]!; };
    const colCnt = options.kind === 'paint-by-numbers' && !strictOnly ? new Int32Array(Math.max(1, palette.length)) : null;
    let alive = 0; if (colCnt) for (const r of regions) if (r.colorIndex >= 0 && r.colorIndex < colCnt.length) { if (colCnt[r.colorIndex] === 0) alive += 1; colCnt[r.colorIndex]! += 1; }
    let merges = 0; const order = regions.map((_, i) => i).sort((u, v) => regions[u]!.pixels - regions[v]!.pixels);
    for (const rid of order) {
      const reg = regions[rid]!; const nb = adj.get(rid); if (find(rid) !== rid || !nb?.size) continue;
      if (strictOnly ? reg.inscribedRadius >= strictRad : reg.pixels >= minAreaPx && reg.inscribedRadius >= minRad) continue;
      if (colCnt && alive <= Math.max(PAINT_COLORS_MIN, Math.round(reqColors * 0.85)) && reg.colorIndex >= 0 && colCnt[reg.colorIndex] === 1 && reg.inscribedRadius >= strictRad && reg.pixels >= 48) continue;
      let best = -1; let bestSc = Infinity; const rL = cL[rid]! / cPx[rid]!; const rA = cA[rid]! / cPx[rid]!; const rB = cB[rid]! / cPx[rid]!;
      for (const [nid, e] of nb) { const rn = find(nid); if (rn === rid) continue; const sameT = regions[rn]!.thingId === reg.thingId; if (!strictOnly && !sameT && (options.kind === 'paint-by-numbers' ? reg.inscribedRadius >= strictRad * 0.92 : reg.pixels >= Math.max(16, minAreaPx * 0.14))) continue; const sc = (oklabDistSq(rL, rA, rB, cL[rn]! / cPx[rn]!, cA[rn]! / cPx[rn]!, cB[rn]! / cPx[rn]!) * 1.3 + (e.gradSum / e.len) * 0.55) / (1 + e.len * 0.04) + (sameT ? 0 : 0.6); if (sc < bestSc) { bestSc = sc; best = rn; } }
      if (best >= 0) { join(rid, best); if (colCnt && reg.colorIndex >= 0 && --colCnt[reg.colorIndex]! === 0) alive -= 1; merges += 1; }
    }
    if (options.kind === 'coloring' && !strictOnly) {
      for (const [u, nb] of adj) for (const [v, e] of nb) {
        if (u >= v) continue; const ru = find(u); const rv = find(v); if (ru === rv || regions[ru]!.thingId !== regions[rv]!.thingId) continue;
        const mg = e.gradSum / e.len; const ss = e.strong / e.len; const uL = cL[ru]! / cPx[ru]!; const vL = cL[rv]! / cPx[rv]!;
        const dc = Math.hypot(cA[ru]! / cPx[ru]! - cA[rv]! / cPx[rv]!, cB[ru]! / cPx[ru]! - cB[rv]! / cPx[rv]!); const dl = Math.abs(uL - vL);
        const faceSkin = regions[u]!.faceHits / regions[u]!.pixels >= 0.45 && regions[v]!.faceHits / regions[v]!.pixels >= 0.45 && uL > 0.36 && vL > 0.36 && dc < 0.052 && dl < 0.28 && mg < 0.095;
        if (faceSkin || (mg < 0.026 && ss <= 0.09 && dc < 0.026 && dl < 0.3) || (mg < 0.043 - t * 0.013 && ss < 0.18 - t * 0.04 && dc < 0.024 - t * 0.005 && dl < 0.14 - t * 0.03)) { if (cPx[ru]! >= cPx[rv]!) join(rv, ru); else join(ru, rv); merges += 1; }
      }
      for (const rid of order) { const reg = regions[rid]!; const nb = adj.get(rid); if (find(rid) === rid && !reg.touchesFrame && nb?.size === 1) { const [[nid, e]] = [...nb.entries()] as [[number, { len: number; gradSum: number; strong: number }]]; const rn = find(nid); if (rn !== rid && regions[rn]!.thingId === reg.thingId && reg.pixels < minAreaPx * (3.2 - t) && e.gradSum / e.len < 0.11) { join(rid, rn); merges += 1; } } }
    }
    if (!merges) return false;
    for (let i = 0; i < n; i += 1) { const rid = regionMap[i]!; if (rid < 0) continue; const rt = find(rid); if (rt !== rid) { labelMap[i] = regions[rt]!.colorIndex; thingMap[i] = regions[rt]!.thingId; } }
    return true;
  };

  onProgress?.(0.62);
  for (let r = 0; r < (options.kind === 'paint-by-numbers' ? 8 : 6); r += 1) { if (signal?.aborted) throw new ColoringPageCancelledError(); if (!mergePass(false)) break; if (r === 0) smooth3x3(1); }
  if (options.kind === 'paint-by-numbers') { for (let k = 0; k < 10 && mergePass(true); k += 1) { /* sweep tiny PBN fields */ } smooth3x3(1); for (let k = 0; k < 4 && mergePass(true); k += 1) { /* final sweep */ } }
  ({ regionMap, regions, distSq } = labelAndPoles(labelMap, thingMap, protectMask, smoothed));

  let namedPalette: PaintPaletteEntry[] = []; let numbers: FieldNumberPlacement[] = []; let referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null = null;
  if (options.kind === 'paint-by-numbers') {
    const used = new Map<number, number>(); let tot = 0; for (const r of regions) { used.set(r.colorIndex, (used.get(r.colorIndex) ?? 0) + r.pixels); tot += r.pixels; }
    const remap = new Int32Array(palette.length).fill(-1); const compact: LabColor[] = []; const shares: number[] = [];
    for (let c = 0; c < palette.length; c += 1) if ((used.get(c) ?? 0) > 0) { remap[c] = compact.length; compact.push(palette[c]!); shares.push(used.get(c)! / Math.max(1, tot)); }
    for (const r of regions) r.colorIndex = remap[r.colorIndex]!;
    namedPalette = namePalette(compact, shares);
    numbers = regions.map((r) => { const cn = r.colorIndex + 1; const maxF = Math.max(1.8, r.inscribedRadius - outerPx * 0.55 - 1.2 / Math.max(1e-4, ptPerPx)) / (cn >= 10 ? 0.76 : 0.54); return { colorNumber: cn, x: r.poleX, y: r.poleY, radius: r.inscribedRadius, fontSize: Math.min(maxF, Math.max(5.5 / Math.max(1e-4, ptPerPx), Math.min(minRad * 1.4, maxF))) }; });
    const full = new Uint8Array(n * 4); for (let i = 0; i < n; i += 1) { const p = regionMap[i]! >= 0 ? compact[regions[regionMap[i]!]!.colorIndex] : null; full[i * 4] = p ? p.r : 255; full[i * 4 + 1] = p ? p.g : 255; full[i * 4 + 2] = p ? p.bl : 255; full[i * 4 + 3] = 255; }
    const thumb = downsamplePixelBuffer({ width: w, height: h, data: full }, 240); referenceImage = { width: thumb.width, height: thumb.height, rgba: thumb.data };
  }

  let sL = 0; let sL2 = 0; let cnt = 0; let hf = 0;
  for (let i = 0; i < n; i += 2) if (!activeMask || activeMask[i]) { const lv = L[i]!; sL += lv; sL2 += lv * lv; cnt += 1; if (Math.abs(lv - smoothed.L[i]!) > 0.045) hf += 1; }
  const meanL = sL / Math.max(1, cnt); const stdL = Math.sqrt(Math.max(0, sL2 / Math.max(1, cnt) - meanL * meanL));
  const msg = meanL < 0.16 && stdL < 0.11 ? 'This photo is very dark, so outlines are hard to see. Try brightening it first, or draw the subject alone.'
    : stdL < 0.055 ? 'This photo has very little contrast, so few shapes stand out. Try adding contrast or drawing the subject alone.'
      : hf / Math.max(1, cnt) > 0.42 && !subjectOnly ? 'This photo has a lot of busy texture. Drawing the subject alone makes a much cleaner coloring page.'
        : regions.length < 3 ? 'Only a couple of shapes stood out. Try raising Detail or picking a subject on the photo.' : null;
  onProgress?.(0.8);
  return { width: w, height: h, original, smoothed, grad, regionMap, distSq, protectMask, subjectMask, hasSubject, palette: namedPalette, numbers, referenceImage, quality: { good: !msg, message: msg, offerSubjectAlone: Boolean(msg && hasSubject && !subjectOnly), regionCount: regions.length } };
}
