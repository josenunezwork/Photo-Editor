/**
 * Multi-shot crowd removal (Take People Away, 3–8 shots) and linear-light burst denoising
 * (Less Noise, 4–12 shots) on aligned photo stacks.
 */

import { alignForPhotographicMerge, frameSharpnessScore } from '@/lib/align/photoAlign';
import { LESS_NOISE_MAX_INPUTS, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { countNoun } from '@/lib/shell/copyFormat';

import { labelComponents } from './connectedComponents';
import { fuseExposures } from './exposureFusion';
import { focusStack } from './focusStack';
import { assertMergeInputs, linToSrgbByte, maxFilter3x3, MergeInputError, SRGB_TO_LIN } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

export const TAKE_PEOPLE_AWAY_MIN_INPUTS = 3;
export const LESS_NOISE_MIN_INPUTS = 4;

export interface ContestedRegion { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly fraction: number; readonly place: string }
export interface RemoveMovingResult { readonly image: RgbaImage; readonly contestedFraction: number; readonly contestedRegions: readonly ContestedRegion[]; readonly notice: string | null }

const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);

export function buildExposureEqualizationLuts(
  images: readonly RgbaImage[],
  referenceIndex = 0,
  activeMask?: Uint8Array,
) {
  const count = images.length, ref = images[referenceIndex]!, { width, height } = ref, nPix = width * height;
  const st = Math.max(1, Math.floor(nPix / 6000));
  const id = Uint8Array.from({ length: 256 }, (_, v) => v);
  const luts: [Uint8Array, Uint8Array, Uint8Array][] = new Array(count);
  luts[referenceIndex] = [id, id, id];

  // Sample 5x5 local averages (when image >= 32 px) so high-ISO noise asymmetry between the
  // unwarped reference and bicubic-warped frames never biases dark-shadow gain/offset into a color cast.
  const rad = Math.min(width, height) >= 32 ? 2 : 0;
  const gridStep = Math.max(1, Math.floor(Math.sqrt(nPix / 1800)));
  for (let k = 0; k < count; k += 1) {
    if (k === referenceIndex) continue;
    const src = images[k]!, ch: [Uint8Array, Uint8Array, Uint8Array] = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
    const refMeans: [number[], number[], number[]] = [[], [], []];
    const srcMeans: [number[], number[], number[]] = [[], [], []];
    for (let y = rad; y < height - rad; y += gridStep) {
      for (let x = rad; x < width - rad; x += gridStep) {
        let rr = 0, rg = 0, rb = 0, sr = 0, sg = 0, sb = 0, n = 0;
        let ok = true;
        for (let dy = -rad; dy <= rad && ok; dy += 1) {
          const row = (y + dy) * width;
          for (let dx = -rad; dx <= rad; dx += 1) {
            const p = (row + x + dx) * 4;
            if (ref.data[p + 3]! < 200 || src.data[p + 3]! < 200) { ok = false; break; }
            rr += ref.data[p]!; rg += ref.data[p + 1]!; rb += ref.data[p + 2]!;
            sr += src.data[p]!; sg += src.data[p + 1]!; sb += src.data[p + 2]!;
            n += 1;
          }
        }
        if (!ok || n === 0) continue;
        const invN = 1 / n;
        refMeans[0].push(rr * invN); refMeans[1].push(rg * invN); refMeans[2].push(rb * invN);
        srcMeans[0].push(sr * invN); srcMeans[1].push(sg * invN); srcMeans[2].push(sb * invN);
      }
    }
    for (let c = 0; c < 3; c += 1) {
      const rm = refMeans[c]!, sm = srcMeans[c]!;
      const ratios: number[] = [], offsets: number[] = [];
      for (let i = 0; i < rm.length; i += 1) {
        const vr = rm[i]!, vs = sm[i]!;
        if (vr >= 16 && vr <= 239 && vs >= 16 && vs <= 239) { ratios.push(vr / vs); offsets.push(vr - vs); }
      }
      if (ratios.length < 32) { ch[c]!.set(id); continue; }
      ratios.sort((a, b) => a - b); offsets.sort((a, b) => a - b);
      const gain = Math.max(0.75, Math.min(1.35, ratios[ratios.length >> 1]!)), off = Math.max(-36, Math.min(36, offsets[offsets.length >> 1]!));
      if (Math.abs(off) < 1.5 && Math.abs(gain - 1) < 0.015) { ch[c]!.set(id); continue; }
      let eG = 0, eO = 0;
      for (let i = ratios.length >> 2; i < (ratios.length * 3) >> 2; i += 1) { eG += Math.abs(ratios[i]! - gain) * 128; eO += Math.abs(offsets[i]! - off); }
      if (eG <= eO) {
        const bs: number[] = [];
        for (let i = 0; i < rm.length; i += 1) {
          const vr = rm[i]!, vs = sm[i]!;
          if (vr >= 16 && vr <= 239 && vs >= 16 && vs <= 239) bs.push(vr - vs * gain);
        }
        bs.sort((a, b) => a - b);
        const bias = bs.length > 0 ? Math.max(-24, Math.min(24, bs[bs.length >> 1]!)) : 0;
        for (let v = 0; v < 256; v += 1) ch[c]![v] = clampByte(v * gain + bias);
      } else for (let v = 0; v < 256; v += 1) ch[c]![v] = clampByte(v + off);
    }
    luts[k] = ch;
  }
  // Estimate per-channel noise sigma from median pairwise differences across consecutive active
  // sharp frames so rejected shaken shots cannot inflate noiseSigma or loosen outlier cuts.
  const activeFrames: number[] = [];
  for (let k = 0; k < count; k += 1) {
    if (!activeMask || activeMask[k]) activeFrames.push(k);
  }
  const diffs: number[] = [];
  const pairCount = Math.min(Math.max(0, activeFrames.length - 1), 6);
  for (let pIdx = 0; pIdx < pairCount; pIdx += 1) {
    const a = activeFrames[pIdx]!, b = activeFrames[pIdx + 1]!;
    const da = images[a]!.data, db = images[b]!.data, la = luts[a]!, lb = luts[b]!;
    for (let i = 0; i < nPix; i += st) {
      const p = i * 4;
      if (da[p + 3]! < 200 || db[p + 3]! < 200) continue;
      for (let c = 0; c < 3; c += 1) {
        const va = la[c]![da[p + c]!]!, vb = lb[c]![db[p + c]!]!;
        if ((va <= 1 && vb <= 1) || (va >= 254 && vb >= 254)) continue;
        diffs.push(Math.abs(va - vb));
      }
    }
  }
  diffs.sort((a, b) => a - b);
  const noiseSigma = diffs.length >= 24 ? Math.max(2, Math.min(45, diffs[diffs.length >> 1]! / (0.6745 * Math.SQRT2))) : 6;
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

export function stackDenoise(
  images: readonly RgbaImage[],
  opts: { readonly referenceIndex?: number; readonly sharpnessScores?: readonly number[] } = {},
): RgbaImage {
  assertMergeInputs(images, LESS_NOISE_MAX_INPUTS);
  if (images.length < LESS_NOISE_MIN_INPUTS) throw new MergeInputError(`Less Noise needs at least ${countNoun(LESS_NOISE_MIN_INPUTS, 'photo')}.`);
  const count = images.length, { width, height } = images[0]!, out = new Uint8ClampedArray(width * height * 4);

  // Reuse alignment's sharpness scores when supplied so 24 MP bursts are never scanned twice.
  const sharp = opts.sharpnessScores && opts.sharpnessScores.length === count
    ? opts.sharpnessScores
    : images.map((im) => frameSharpnessScore(im));
  let refIdx = opts.referenceIndex !== undefined && opts.referenceIndex >= 0 && opts.referenceIndex < count
    ? opts.referenceIndex
    : 0;
  if (opts.referenceIndex === undefined) {
    for (let k = 1; k < count; k += 1) if (sharp[k]! > sharp[refIdx]! + 1e-6) refIdx = k;
  }
  const sortedSharp = [...sharp].sort((a, b) => a - b);
  const medSharp = sortedSharp[count >> 1]!;
  const devs = sharp.map((s) => Math.abs(s - medSharp)).sort((a, b) => a - b);
  const madSharp = devs[count >> 1]!;
  const activeMask = new Uint8Array(count).fill(1);
  if (medSharp > 0.002) {
    // Allow normal subpixel-warp softening (~3-6%) while dropping genuine camera shake (~12-30% drop).
    const dropThreshold = Math.min(medSharp * 0.90, medSharp - madSharp * 5);
    let activeCount = count;
    for (let k = 0; k < count; k += 1) {
      if (k !== refIdx && sharp[k]! < dropThreshold && activeCount > 2) {
        activeMask[k] = 0;
        activeCount -= 1;
      }
    }
  }

  const { luts, noiseSigma } = buildExposureEqualizationLuts(images, refIdx, activeMask);
  let coarse: { cw: number; ch: number; scale: number; diffs: Uint8Array[] } | null = null;
  if (Math.min(width, height) >= 32) {
    // 8x8 blocks suppress sensor noise 8x while sharply isolating moving objects and unaligned shots.
    const boxScale = Math.min(width, height) >= 96 ? 8 : 4;
    const { cw, ch, scale, rgbs, valids } = buildCoarseBoxes(images, luts, boxScale, Math.max(1, boxScale >> 2));
    const cells = cw * ch;
    const medRgb = new Uint8Array(cells * 3);
    const medValid = new Uint8Array(cells);
    const colR: number[] = [], colG: number[] = [], colB: number[] = [];
    for (let ci = 0; ci < cells; ci += 1) {
      colR.length = 0; colG.length = 0; colB.length = 0;
      for (let k = 0; k < count; k += 1) {
        if (!activeMask[k] || !valids[k]![ci]) continue;
        colR.push(rgbs[k]![ci * 3]!); colG.push(rgbs[k]![ci * 3 + 1]!); colB.push(rgbs[k]![ci * 3 + 2]!);
      }
      if (colR.length === 0) continue;
      colR.sort((a, b) => a - b); colG.sort((a, b) => a - b); colB.sort((a, b) => a - b);
      const mid = colR.length >> 1;
      medRgb[ci * 3] = colR[mid]!; medRgb[ci * 3 + 1] = colG[mid]!; medRgb[ci * 3 + 2] = colB[mid]!;
      medValid[ci] = 1;
    }
    const diffs: Uint8Array[] = [];
    const globalCut = Math.max(16, noiseSigma * 1.1 + 10);
    for (let k = 0; k < count; k += 1) {
      const diff = new Uint8Array(cells);
      let badCells = 0, validCells = 0;
      for (let ci = 0; ci < cells; ci += 1) {
        if (!medValid[ci] || !valids[k]![ci]) { diff[ci] = 255; continue; }
        const d = Math.max(
          Math.abs(medRgb[ci * 3]! - rgbs[k]![ci * 3]!),
          Math.abs(medRgb[ci * 3 + 1]! - rgbs[k]![ci * 3 + 1]!),
          Math.abs(medRgb[ci * 3 + 2]! - rgbs[k]![ci * 3 + 2]!),
        );
        diff[ci] = d;
        validCells += 1;
        if (d > globalCut) badCells += 1;
      }
      // Drop globally unaligned frames (which would otherwise smear or double edges).
      if (k !== refIdx && activeMask[k] && validCells > 32 && badCells / validCells > 0.42) {
        let remain = 0;
        for (let j = 0; j < count; j += 1) if (activeMask[j]) remain += 1;
        if (remain > 2) activeMask[k] = 0;
      }
      diffs.push(maxFilter3x3(diff, cw, ch));
    }
    coarse = { cw, ch, scale, diffs };
  }

  const activeIndices: number[] = [];
  for (let k = 0; k < count; k += 1) if (activeMask[k]) activeIndices.push(k);
  const nAct = activeIndices.length;

  const cCut = Math.max(14, noiseSigma * 0.9 + 10);
  const pCut = Math.max(28, noiseSigma * 3.8 + 12);
  const cWLut = Float32Array.from({ length: 256 }, (_, d) => 1 / (1 + (d / cCut) ** 4));
  const pWLut = Float32Array.from({ length: 256 }, (_, d) => 1 / (1 + (d / pCut) ** 4));
  const linLuts = luts.map(([lr, lg, lb]) => [
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lr[v]!]!),
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lg[v]!]!),
    Float32Array.from({ length: 256 }, (_, v) => SRGB_TO_LIN[lb[v]!]!),
  ] as const);
  const datas = images.map((im) => im.data);

  // Per-pixel scratch buffers reused across all pixels.
  const pixR = new Uint8Array(nAct), pixG = new Uint8Array(nAct), pixB = new Uint8Array(nAct), pixA = new Uint8Array(nAct);
  const pixWc = new Float32Array(nAct);

  for (let y = 0; y < height; y += 1) {
    const cRow = coarse ? Math.min(coarse.ch - 1, (y / coarse.scale) | 0) * coarse.cw : 0;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const ci = coarse ? cRow + Math.min(coarse.cw - 1, (x / coarse.scale) | 0) : 0;

      // Pass 1: coarse-weighted consensus estimate (far quieter than any single noisy reference pixel).
      let estR = 0, estG = 0, estB = 0, estW = 0;
      let anyOpaque = false;
      for (let ai = 0; ai < nAct; ai += 1) {
        const k = activeIndices[ai]!;
        const d = datas[k]!, ak = d[p + 3]!;
        pixA[ai] = ak;
        if (ak === 0) { pixWc[ai] = 0; continue; }
        anyOpaque = true;
        const l = luts[k]!;
        const r = l[0][d[p]!]!, g = l[1][d[p + 1]!]!, b = l[2][d[p + 2]!]!;
        pixR[ai] = r; pixG[ai] = g; pixB[ai] = b;
        const wc = coarse ? cWLut[coarse.diffs[k]![ci]!]! : 1;
        pixWc[ai] = wc;
        if (wc >= 0.08) {
          const w = wc * (ak / 255);
          estR += r * w; estG += g * w; estB += b * w; estW += w;
        }
      }
      if (!anyOpaque) continue;

      let sR = 0, sG = 0, sB = 0, sA = 0, sW = 0;
      if (estW > 0) {
        const invEst = 1 / estW;
        const mR = estR * invEst, mG = estG * invEst, mB = estB * invEst;
        for (let ai = 0; ai < nAct; ai += 1) {
          const ak = pixA[ai]!;
          if (ak === 0) continue;
          const wc = pixWc[ai]!;
          if (wc < 0.02) continue;
          const dr = Math.abs(pixR[ai]! - mR), dg = Math.abs(pixG[ai]! - mG), db = Math.abs(pixB[ai]! - mB);
          const dp = (dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db)) | 0;
          const w = wc * pWLut[dp > 255 ? 255 : dp]! * (ak / 255);
          if (w < 0.005) continue;
          const k = activeIndices[ai]!, d = datas[k]!, ll = linLuts[k]!;
          sR += ll[0][d[p]!]! * w; sG += ll[1][d[p + 1]!]! * w; sB += ll[2][d[p + 2]!]! * w; sA += ak * w; sW += w;
        }
      }
      if (sW <= 0) {
        // Fallback if all active frames disagreed locally: take reference (if opaque) or first opaque active frame.
        let pick = -1;
        if (datas[refIdx]![p + 3]! > 0) {
          pick = refIdx;
        } else {
          for (let ai = 0; ai < nAct; ai += 1) {
            if (pixA[ai]! > 0) { pick = activeIndices[ai]!; break; }
          }
        }
        if (pick >= 0) {
          const d = datas[pick]!, ll = linLuts[pick]!, ak = d[p + 3]!;
          sR = ll[0][d[p]!]!; sG = ll[1][d[p + 1]!]!; sB = ll[2][d[p + 2]!]!; sA = ak; sW = 1;
        }
      }
      if (sW <= 0) continue;
      const inv = 1 / sW;
      out[p] = linToSrgbByte(sR * inv);
      out[p + 1] = linToSrgbByte(sG * inv);
      out[p + 2] = linToSrgbByte(sB * inv);
      out[p + 3] = Math.min(255, (sA * inv + 0.5) | 0);
    }
  }
  return { width, height, data: out };
}

export interface PhotographicMergeRunResult {
  readonly image: RgbaImage;
  readonly notice?: string;
  /** Number of source shots actually combined (may be `< images.length` when stray shots are excluded). */
  readonly keptCount?: number;
}

/**
 * Single shared aligned Photographic Merge pipeline invoked by `multiLayerMerge.worker.ts`,
 * the main-thread fallback in `layerMergeRun.ts`, and `scripts/score/stacks.ts`.
 */
export function runPhotographicMerge(
  kind: MultiLayerMergeKind,
  images: readonly RgbaImage[],
  opts: {
    readonly align?: boolean;
    readonly strength?: number;
    readonly layerNames?: readonly string[];
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  } = {},
): PhotographicMergeRunResult {
  let frames = images;
  const notices: string[] = [];
  let denoiseRefIdx: number | undefined;
  let denoiseSharpness: readonly number[] | undefined;

  if (opts.align !== false) {
    const aligned = alignForPhotographicMerge(kind, images, {
      layerNames: opts.layerNames,
      onProgress: opts.onProgress ? (f, step) => opts.onProgress!(f * 0.72, step) : undefined,
      releaseInput: opts.releaseInput,
    });
    frames = aligned.images;
    if (aligned.notice) notices.push(aligned.notice);
    if (kind === 'less-noise') {
      denoiseRefIdx = aligned.referenceIndex;
      denoiseSharpness = aligned.sharpnessScores;
    }
    opts.onProgress?.(0.75, 'Combining photos…');
  }

  let image: RgbaImage;
  let keptCount: number | undefined;
  if (kind === 'exposure-fusion') {
    if (opts.align !== false) keptCount = frames.length;
    image = frames.length === 1
      ? { width: frames[0]!.width, height: frames[0]!.height, data: new Uint8ClampedArray(frames[0]!.data) }
      : fuseExposures(frames, opts.strength !== undefined ? { strength: opts.strength } : undefined);
  } else if (kind === 'focus-stack') {
    image = focusStack(frames);
  } else if (kind === 'take-people-away') {
    const rm = removeMovingObjects(frames);
    image = rm.image;
    if (rm.notice) notices.push(rm.notice);
  } else {
    image = stackDenoise(frames, {
      referenceIndex: denoiseRefIdx,
      sharpnessScores: denoiseSharpness,
    });
  }
  return {
    image,
    ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
    ...(keptCount !== undefined ? { keptCount } : {}),
  };
}
