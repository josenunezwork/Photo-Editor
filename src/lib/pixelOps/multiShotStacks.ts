/**
 * Multi-shot crowd removal (Take People Away, 3–8 shots) and linear-light burst denoising
 * (Less Noise, 4–8 shots) on aligned photo stacks.
 */

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { countNoun } from '@/lib/shell/copyFormat';

import { labelComponents } from './connectedComponents';
import { assertMergeInputs, MergeInputError } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

export const TAKE_PEOPLE_AWAY_MIN_INPUTS = 3;
export const LESS_NOISE_MIN_INPUTS = 4;

export interface ContestedRegion { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly fraction: number; readonly place: string }
export interface RemoveMovingResult { readonly image: RgbaImage; readonly contestedFraction: number; readonly contestedRegions: readonly ContestedRegion[]; readonly notice: string | null }

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
const LIN_SIZE = 4096;
const LIN_TO_SRGB = Uint8Array.from({ length: LIN_SIZE + 1 }, (_, i) => Math.round(linearToSrgbChannel(i / LIN_SIZE) * 255));
const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);

export function buildExposureEqualizationLuts(images: readonly RgbaImage[]) {
  const count = images.length, ref = images[0]!, nPix = ref.width * ref.height, st = Math.max(1, Math.floor(nPix / 6000));
  const id = Uint8Array.from({ length: 256 }, (_, v) => v);
  const luts: [Uint8Array, Uint8Array, Uint8Array][] = [[id, id, id]];
  for (let k = 1; k < count; k += 1) {
    const src = images[k]!, ch: [Uint8Array, Uint8Array, Uint8Array] = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
    for (let c = 0; c < 3; c += 1) {
      const ratios: number[] = [], offsets: number[] = [];
      for (let i = 0; i < nPix; i += st) {
        const p = i * 4;
        if (ref.data[p + 3]! < 200 || src.data[p + 3]! < 200) continue;
        const vr = ref.data[p + c]!, vs = src.data[p + c]!;
        if (vr >= 16 && vr <= 239 && vs >= 16 && vs <= 239) { ratios.push(vr / vs); offsets.push(vr - vs); }
      }
      if (ratios.length < 32) { ch[c]!.set(id); continue; }
      ratios.sort((a, b) => a - b); offsets.sort((a, b) => a - b);
      const gain = Math.max(0.75, Math.min(1.35, ratios[ratios.length >> 1]!)), off = Math.max(-36, Math.min(36, offsets[offsets.length >> 1]!));
      let eG = 0, eO = 0;
      for (let i = ratios.length >> 2; i < (ratios.length * 3) >> 2; i += 1) { eG += Math.abs(ratios[i]! - gain) * 128; eO += Math.abs(offsets[i]! - off); }
      if (eG <= eO) {
        const bs: number[] = [];
        for (let i = 0; i < nPix; i += st) {
          const p = i * 4, vr = ref.data[p + c]!, vs = src.data[p + c]!;
          if (ref.data[p + 3]! >= 200 && src.data[p + 3]! >= 200 && vr >= 16 && vr <= 239 && vs >= 16 && vs <= 239) bs.push(vr - vs * gain);
        }
        bs.sort((a, b) => a - b);
        const bias = bs.length > 0 ? Math.max(-24, Math.min(24, bs[bs.length >> 1]!)) : 0;
        for (let v = 0; v < 256; v += 1) ch[c]![v] = clampByte(v * gain + bias);
      } else for (let v = 0; v < 256; v += 1) ch[c]![v] = clampByte(v + off);
    }
    luts.push(ch);
  }
  const diffs: number[] = [];
  for (let i = 0; i < nPix; i += st) {
    const p = i * 4;
    let best = 255;
    for (let a = 0; a < count; a += 1) if (images[a]!.data[p + 3]! >= 200) {
      const la = luts[a]!, ra = la[0][images[a]!.data[p]!]!, ga = la[1][images[a]!.data[p + 1]!]!, ba = la[2][images[a]!.data[p + 2]!]!;
      for (let b = a + 1; b < count; b += 1) if (images[b]!.data[p + 3]! >= 200) {
        const lb = luts[b]!;
        const d = Math.max(Math.abs(ra - lb[0][images[b]!.data[p]!]!), Math.abs(ga - lb[1][images[b]!.data[p + 1]!]!), Math.abs(ba - lb[2][images[b]!.data[p + 2]!]!));
        if (d < best) best = d;
      }
    }
    if (best < 255) diffs.push(best);
  }
  diffs.sort((a, b) => a - b);
  const noiseSigma = diffs.length >= 16 ? Math.max(2, Math.min(40, diffs[diffs.length >> 1]! / (0.6745 * Math.SQRT2))) : 6;
  return { luts, noiseSigma };
}

function buildCoarseBoxes(images: readonly RgbaImage[], luts: readonly (readonly [Uint8Array, Uint8Array, Uint8Array])[], scale: number, step: number) {
  const { width, height } = images[0]!, cw = Math.max(4, Math.ceil(width / scale)), ch = Math.max(4, Math.ceil(height / scale)), cells = cw * ch;
  const rgbs: Uint8Array[] = [], valids: Uint8Array[] = [];
  for (let k = 0; k < images.length; k += 1) {
    const rgb = new Uint8Array(cells * 3), val = new Uint8Array(cells), src = images[k]!.data, lut = luts[k]!;
    for (let cy = 0; cy < ch; cy += 1) for (let cx = 0; cx < cw; cx += 1) {
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let y = cy * scale; y < Math.min(height, (cy + 1) * scale); y += step) for (let x = cx * scale; x < Math.min(width, (cx + 1) * scale); x += step) {
        const p = (y * width + x) * 4;
        if (src[p + 3]! < 128) continue;
        sr += lut[0][src[p]!]!; sg += lut[1][src[p + 1]!]!; sb += lut[2][src[p + 2]!]!; n += 1;
      }
      if (n > 0) { const ci = cy * cw + cx; rgb[ci * 3] = (sr / n + 0.5) | 0; rgb[ci * 3 + 1] = (sg / n + 0.5) | 0; rgb[ci * 3 + 2] = (sb / n + 0.5) | 0; val[ci] = 1; }
    }
    rgbs.push(rgb); valids.push(val);
  }
  return { cw, ch, scale, rgbs, valids };
}

function maxFilter3x3(src: Uint8Array, cw: number, ch: number): Uint8Array {
  const dst = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    let mx = 0;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(ch - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(cw - 1, x + 1); xx += 1) {
      const v = src[yy * cw + xx]!; if (v > mx) mx = v;
    }
    dst[y * cw + x] = mx;
  }
  return dst;
}

export function removeMovingObjects(images: readonly RgbaImage[]): RemoveMovingResult {
  assertMergeInputs(images);
  if (images.length < TAKE_PEOPLE_AWAY_MIN_INPUTS) throw new MergeInputError(`Take People Away needs at least ${countNoun(TAKE_PEOPLE_AWAY_MIN_INPUTS, 'photo')}.`);
  const count = images.length, { width, height } = images[0]!, nPix = width * height, out = new Uint8ClampedArray(nPix * 4);
  const { luts, noiseSigma } = buildExposureEqualizationLuts(images);
  const threshold = Math.max(18, Math.min(38, Math.round(noiseSigma * 4.5 + 8)));
  const weightLut = Float32Array.from({ length: 256 }, (_, d) => Math.exp(-(d * d) / (2 * threshold * threshold)));

  let coarse: { cw: number; ch: number; scale: number; outlier: Uint8Array[] } | null = null;
  if (Math.min(width, height) >= 48) {
    const scale = Math.max(2, Math.min(8, Math.floor(Math.max(width, height) / 480) || 2));
    const { cw, ch, rgbs, valids } = buildCoarseBoxes(images, luts, scale, Math.max(1, scale >> 1));
    const coarseT = Math.max(12, Math.round(threshold * 0.72)), raw = Array.from({ length: count }, () => new Uint8Array(cw * ch));
    for (let ci = 0; ci < cw * ch; ci += 1) {
      let bestC = 0, bestA = -1;
      for (let a = 0; a < count; a += 1) if (valids[a]![ci]) {
        let c = 0;
        for (let b = 0; b < count; b += 1) if (valids[b]![ci] && Math.max(Math.abs(rgbs[a]![ci * 3]! - rgbs[b]![ci * 3]!), Math.abs(rgbs[a]![ci * 3 + 1]! - rgbs[b]![ci * 3 + 1]!), Math.abs(rgbs[a]![ci * 3 + 2]! - rgbs[b]![ci * 3 + 2]!)) <= coarseT) c += 1;
        if (c > bestC) { bestC = c; bestA = a; }
      }
      if (bestC >= 2 && bestA >= 0) for (let k = 0; k < count; k += 1) if (valids[k]![ci] && Math.max(Math.abs(rgbs[bestA]![ci * 3]! - rgbs[k]![ci * 3]!), Math.abs(rgbs[bestA]![ci * 3 + 1]! - rgbs[k]![ci * 3 + 1]!), Math.abs(rgbs[bestA]![ci * 3 + 2]! - rgbs[k]![ci * 3 + 2]!)) > coarseT) raw[k]![ci] = 1;
    }
    coarse = { cw, ch, scale, outlier: raw.map((r) => maxFilter3x3(r, cw, ch)) };
  }

  const cCell = Math.max(4, Math.min(32, Math.ceil(Math.max(width, height) / 160))), cGW = Math.max(1, Math.ceil(width / cCell)), cGH = Math.max(1, Math.ceil(height / cCell));
  const contestedCounts = new Uint32Array(cGW * cGH), datas = images.map((im) => im.data);
  const rs = new Uint8Array(count), gs = new Uint8Array(count), bs = new Uint8Array(count), as = new Uint8Array(count), vIdx = new Uint8Array(count), oFlg = new Uint8Array(count);
  let totalContested = 0;

  for (let y = 0; y < height; y += 1) {
    let prevOk = false, pR = 0, pG = 0, pB = 0;
    const cRow = coarse ? Math.min(coarse.ch - 1, (y / coarse.scale) | 0) * coarse.cw : 0;
    const gRow = Math.min(cGH - 1, (y / cCell) | 0) * cGW;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, ci = coarse ? cRow + Math.min(coarse.cw - 1, (x / coarse.scale) | 0) : 0;
      let nV = 0, nClean = 0;
      for (let k = 0; k < count; k += 1) {
        const d = datas[k]!, a = d[p + 3]!; as[k] = a;
        if (a === 0) continue;
        const l = luts[k]!; rs[k] = l[0][d[p]!]!; gs[k] = l[1][d[p + 1]!]!; bs[k] = l[2][d[p + 2]!]!;
        const f = coarse ? coarse.outlier[k]![ci]! : 0; oFlg[k] = f; if (!f) nClean += 1; vIdx[nV++] = k;
      }
      if (nV === 0) { prevOk = false; continue; }
      if (nV === 1) { const k = vIdx[0]!; out[p] = rs[k]!; out[p + 1] = gs[k]!; out[p + 2] = bs[k]!; out[p + 3] = as[k]!; pR = rs[k]!; pG = gs[k]!; pB = bs[k]!; prevOk = true; continue; }

      const filter = nClean >= 2;
      let bAnchor = vIdx[0]!, bCnt = 0, bScore = -1;
      for (let ai = 0; ai < nV; ai += 1) {
        const a = vIdx[ai]!; if (filter && oFlg[a]) continue;
        let cnt = 0, sc = 0;
        for (let bi = 0; bi < nV; bi += 1) {
          const b = vIdx[bi]!; if (filter && oFlg[b]) continue;
          const dist = Math.max(Math.abs(rs[a]! - rs[b]!), Math.abs(gs[a]! - gs[b]!), Math.abs(bs[a]! - bs[b]!));
          if (dist <= threshold) { cnt += 1; sc += weightLut[dist]!; }
        }
        if (cnt > bCnt || (cnt === bCnt && sc > bScore)) { bCnt = cnt; bScore = sc; bAnchor = a; }
      }
      if (bCnt >= 2) {
        let sr = 0, sg = 0, sb = 0, sa = 0, sw = 0;
        for (let bi = 0; bi < nV; bi += 1) {
          const b = vIdx[bi]!; if (filter && oFlg[b]) continue;
          const dist = Math.max(Math.abs(rs[bAnchor]! - rs[b]!), Math.abs(gs[bAnchor]! - gs[b]!), Math.abs(bs[bAnchor]! - bs[b]!));
          if (dist <= threshold) { const w = weightLut[dist]!; sr += rs[b]! * w; sg += gs[b]! * w; sb += bs[b]! * w; sa += as[b]! * w; sw += w; }
        }
        out[p] = pR = (sr / sw + 0.5) | 0; out[p + 1] = pG = (sg / sw + 0.5) | 0; out[p + 2] = pB = (sb / sw + 0.5) | 0; out[p + 3] = (sa / sw + 0.5) | 0; prevOk = true;
      } else {
        if (nV >= TAKE_PEOPLE_AWAY_MIN_INPUTS) {
          let minP = 255, lGrad = 0;
          for (let ai = 0; ai < nV; ai += 1) for (let bi = ai + 1; bi < nV; bi += 1) {
            const a = vIdx[ai]!, b = vIdx[bi]!;
            const d = Math.max(Math.abs(rs[a]! - rs[b]!), Math.abs(gs[a]! - gs[b]!), Math.abs(bs[a]! - bs[b]!));
            if (d < minP) minP = d;
          }
          if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
            const rd = datas[vIdx[0]!]!, rl = luts[vIdx[0]!]!;
            const gx = Math.max(Math.abs(rl[0][rd[p + 4]!]! - rl[0][rd[p - 4]!]!), Math.abs(rl[1][rd[p + 5]!]! - rl[1][rd[p - 3]!]!), Math.abs(rl[2][rd[p + 6]!]! - rl[2][rd[p - 2]!]!));
            const gy = Math.max(Math.abs(rl[0][rd[p + width * 4]!]! - rl[0][rd[p - width * 4]!]!), Math.abs(rl[1][rd[p + width * 4 + 1]!]! - rl[1][rd[p - width * 4 + 1]!]!), Math.abs(rl[2][rd[p + width * 4 + 2]!]! - rl[2][rd[p - width * 4 + 2]!]!));
            lGrad = Math.max(gx, gy);
          }
          if (minP > threshold + Math.min(48, (lGrad * 0.45) | 0)) {
            totalContested += 1;
            const gIdx = gRow + Math.min(cGW - 1, (x / cCell) | 0);
            contestedCounts[gIdx] = contestedCounts[gIdx]! + 1;
          }
        }
        let chosen = vIdx[0]!, bestC = Infinity;
        for (let ai = 0; ai < nV; ai += 1) {
          const a = vIdx[ai]!;
          let cost = prevOk ? (Math.abs(rs[a]! - pR) + Math.abs(gs[a]! - pG) + Math.abs(bs[a]! - pB)) * nV * 0.45 : 0;
          for (let bi = 0; bi < nV; bi += 1) if (bi !== ai) { const b = vIdx[bi]!; cost += Math.abs(rs[a]! - rs[b]!) + Math.abs(gs[a]! - gs[b]!) + Math.abs(bs[a]! - bs[b]!); }
          if (cost < bestC) { bestC = cost; chosen = a; }
        }
        out[p] = pR = rs[chosen]!; out[p + 1] = pG = gs[chosen]!; out[p + 2] = pB = bs[chosen]!; out[p + 3] = as[chosen]!; prevOk = true;
      }
    }
  }

  const active = new Uint8Array(cGW * cGH), cellMin = Math.max(3, Math.floor(cCell * cCell * 0.28));
  for (let i = 0; i < active.length; i += 1) if (contestedCounts[i]! >= cellMin) active[i] = 1;
  const labelled = labelComponents(active, cGW, cGH, 4);
  const compPix = new Uint32Array(labelled.components.length + 1);
  for (let i = 0; i < labelled.labels.length; i += 1) { const lb = labelled.labels[i]!; if (lb > 0) compPix[lb] = compPix[lb]! + contestedCounts[i]!; }
  const regions: ContestedRegion[] = [];
  for (const c of labelled.components) {
    const pix = compPix[c.id]!, frac = pix / Math.max(1, nPix);
    if (pix < 24 || frac < 0.0004) continue;
    const x = Math.min(width - 1, c.box.x * cCell), y = Math.min(height - 1, c.box.y * cCell);
    const rw = Math.max(1, Math.min(width, (c.box.x + c.box.width) * cCell) - x), rh = Math.max(1, Math.min(height, (c.box.y + c.box.height) * cCell) - y);
    const v = (y + rh * 0.5) / height < 0.34 ? 'top' : (y + rh * 0.5) / height > 0.66 ? 'bottom' : 'middle';
    const h = (x + rw * 0.5) / width < 0.34 ? 'left' : (x + rw * 0.5) / width > 0.66 ? 'right' : 'center';
    const place = v === 'middle' && h === 'center' ? 'the center' : v === 'middle' ? `the ${h}` : h === 'center' ? `the ${v}` : `the ${v} ${h}`;
    regions.push({ x, y, width: rw, height: rh, fraction: frac, place });
  }
  regions.sort((a, b) => b.fraction - a.fraction);
  const places = [...new Set(regions.map((r) => r.place))].slice(0, 3);
  const where = places.length === 1 ? `near ${places[0]}` : places.length === 2 ? `near ${places[0]} and ${places[1]}` : `near ${places[0]}, ${places[1]}, and ${places[2]}`;
  return { image: { width, height, data: out }, contestedFraction: totalContested / Math.max(1, nPix), contestedRegions: regions, notice: places.length > 0 ? `All shots differed ${where}; chose the most likely look there.` : null };
}

export function stackDenoise(images: readonly RgbaImage[]): RgbaImage {
  assertMergeInputs(images);
  if (images.length < LESS_NOISE_MIN_INPUTS) throw new MergeInputError(`Less Noise needs at least ${countNoun(LESS_NOISE_MIN_INPUTS, 'photo')}.`);
  const count = images.length, { width, height } = images[0]!, out = new Uint8ClampedArray(width * height * 4);
  const { luts, noiseSigma } = buildExposureEqualizationLuts(images);
  let coarse: { cw: number; ch: number; scale: number; diffs: Uint8Array[] } | null = null;
  if (Math.min(width, height) >= 32) {
    const { cw, ch, scale, rgbs, valids } = buildCoarseBoxes(images, luts, 4, 1);
    const diffs: Uint8Array[] = [new Uint8Array(cw * ch)];
    for (let k = 1; k < count; k += 1) {
      const diff = new Uint8Array(cw * ch);
      for (let i = 0; i < cw * ch; i += 1) diff[i] = !valids[0]![i] || !valids[k]![i] ? 255 : Math.max(Math.abs(rgbs[0]![i * 3]! - rgbs[k]![i * 3]!), Math.abs(rgbs[0]![i * 3 + 1]! - rgbs[k]![i * 3 + 1]!), Math.abs(rgbs[0]![i * 3 + 2]! - rgbs[k]![i * 3 + 2]!));
      diffs.push(maxFilter3x3(diff, cw, ch));
    }
    coarse = { cw, ch, scale, diffs };
  }
  const cCut = Math.max(12, noiseSigma * 1.15 + 7), pCut = Math.max(24, noiseSigma * 4.2 + 12);
  const cWLut = Float32Array.from({ length: 256 }, (_, d) => 1 / (1 + (d / cCut) ** 4));
  const pWLut = Float32Array.from({ length: 256 }, (_, d) => 1 / (1 + (d / pCut) ** 4));
  const linLuts = luts.map(([lr, lg, lb]) => [Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lr[v]!]!), Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lg[v]!]!), Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lb[v]!]!)] as const);
  const refD = images[0]!.data, datas = images.map((im) => im.data);

  for (let y = 0; y < height; y += 1) {
    const cRow = coarse ? Math.min(coarse.ch - 1, (y / coarse.scale) | 0) * coarse.cw : 0;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, ci = coarse ? cRow + Math.min(coarse.cw - 1, (x / coarse.scale) | 0) : 0;
      const refA = refD[p + 3]!;
      let sR = 0, sG = 0, sB = 0, sA = 0, sW = 0;
      if (refA > 0) {
        const r0 = refD[p]!, g0 = refD[p + 1]!, b0 = refD[p + 2]!;
        sR = SRGB_TO_LIN[r0]!; sG = SRGB_TO_LIN[g0]!; sB = SRGB_TO_LIN[b0]!; sA = refA; sW = 1;
        for (let k = 1; k < count; k += 1) {
          const d = datas[k]!, ak = d[p + 3]!;
          if (ak === 0) continue;
          const wc = coarse ? cWLut[coarse.diffs[k]![ci]!]! : 1;
          if (wc < 0.01) continue;
          const l = luts[k]!, dp = Math.max(Math.abs(l[0][d[p]!]! - r0), Math.abs(l[1][d[p + 1]!]! - g0), Math.abs(l[2][d[p + 2]!]! - b0));
          const w = wc * pWLut[dp]! * (ak / 255);
          if (w < 0.005) continue;
          const ll = linLuts[k]!; sR += ll[0][d[p]!]! * w; sG += ll[1][d[p + 1]!]! * w; sB += ll[2][d[p + 2]!]! * w; sA += ak * w; sW += w;
        }
      } else {
        for (let k = 1; k < count; k += 1) {
          const d = datas[k]!, ak = d[p + 3]!; if (ak === 0) continue;
          const w = ak / 255, ll = linLuts[k]!; sR += ll[0][d[p]!]! * w; sG += ll[1][d[p + 1]!]! * w; sB += ll[2][d[p + 2]!]! * w; sA += ak * w; sW += w;
        }
      }
      if (sW <= 0) continue;
      const inv = 1 / sW;
      out[p] = LIN_TO_SRGB[Math.max(0, Math.min(LIN_SIZE, (sR * inv * LIN_SIZE + 0.5) | 0))]!;
      out[p + 1] = LIN_TO_SRGB[Math.max(0, Math.min(LIN_SIZE, (sG * inv * LIN_SIZE + 0.5) | 0))]!;
      out[p + 2] = LIN_TO_SRGB[Math.max(0, Math.min(LIN_SIZE, (sB * inv * LIN_SIZE + 0.5) | 0))]!;
      out[p + 3] = Math.min(255, (sA * inv + 0.5) | 0);
    }
  }
  return { width, height, data: out };
}
