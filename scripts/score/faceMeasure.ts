/**
 * Perceptual measures for face retouching: whether the drawn fault is gone to the eye, and whether pores, beauty marks,
 * lashes, brows, nostrils, lip line, natural skin color (no gray), and face shape stayed intact.
 * On clean (untouched) faces, measures whether anything changed that a person sees.
 */
import { linearLuma709, linearToSrgbChannel } from '@/lib/color/color';
import { LINEAR } from '@/lib/hand/patch';
import { boxBlurPlane } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { deltaE2000Lab, srgb8ToLabInto } from '@/lib/marketplace/color';
import { FACES, type FaceCase, type FracBox } from './faceCases';
import type { FaceScene, PixelBox } from './faceScene';

export interface FaceMetrics {
  /** Weighted mean Lab ΔE of the drawn fault before repair (0 on clean faces). */
  readonly faultBefore: number;
  /** Weighted mean Lab ΔE of the drawn fault after repair (smoothed at pore scale so re-synthesized grain isn't penalized). */
  readonly faultAfter: number;
  /** Fraction of the fault remaining (`faultAfter / faultBefore`); 0 is gone, 1 is untouched. */
  readonly leftShare: number;
  /** 95th-percentile smoothed ΔE inside the fault core — catches half-erased spots or scratch tips. */
  readonly faultPeak: number;
  /** 95th-percentile smoothed ΔE in the ring just outside the fault — catches dark/bright halos or hard seams. */
  readonly halo: number;
  /** Change in fine pore/grain energy inside edited skin, in log2 doublings (negative = waxy/blurred). */
  readonly poresLost: number;
  /** Worst 10th-percentile tile of pore energy ratio over changed skin (catches a localized waxy patch). */
  readonly poresWorst: number;
  /** Positive chroma drop (CIELAB ΔC loss) inside edited skin — catches skin turning muddy/gray. */
  readonly gray: number;
  /** Max 95th-percentile ΔE across protected features (brows, eyes/lashes, nostrils, lips, natural marks). */
  readonly features: number;
  /** Which protected feature changed the most (for failure diagnosis). */
  readonly worstFeature: string;
  /** 99th-percentile ΔE outside the face box — catches stray edits or face-contour bleed. */
  readonly outside: number;
  /** Structural edge loss (1 - gradient correlation) on face features/contour — catches face-shape shifts or edge blur. */
  readonly shape: number;
  /** On clean faces: 99th-percentile smoothed ΔE across the face. */
  readonly cleanBroad: number;
  /** On clean faces: max tile-mean ΔE across face skin (catches a single falsely removed mole/freckle/glint). */
  readonly cleanSpot: number;
  /** Under an eye: how far the treated place turned toward green (Lab a*) or yellow (Lab b*), shade left out, 95th percentile. 0 for other faults. */
  readonly greener: number;
  readonly yellower: number;
}

/**
 * Bar calibrated by eye on the 20 work-half calibration contact sheets (ranked bad -> good before measuring the count half):
 * - Passing damaged results had leftShare <= 41% (w01 15% dE 0.9, w11 41% dE 2.1, w03 41% dE 3.5), halo <= 2.1, feat <= 2.4;
 * - Failing damaged results had leftShare >= 66% (w02 66% missed forehead pimple, w12 69% visible shine, w06-w07/w13-w14 >= 86%);
 * - Passing clean results had cleanBroad <= 2.0 and cleanSpot <= 3.6 (w18 0/0, w19 2.0/3.6);
 * - Failing clean results had cleanBroad >= 2.9 and cleanSpot >= 6.8 (w17 2.9/6.8, w20 5.9/8.5, w16 3.1/16.1).
 */
export const FACE_BAR = {
  /** Drawn fault must drop below this fraction of its original ΔE (unless residual ΔE is already imperceptible <= faultAfter). */
  leftShare: 0.48,
  faultAfter: 2.2,
  faultPeak: 8.5,
  halo: 5.5,
  /** More negative than this means visibly waxy/blurred pores. */
  poresLost: -0.35,
  poresWorst: -0.60,
  /** Positive chroma drop beyond this means skin went visibly gray/muddy. */
  gray: 3.8,
  /** Protected features (brows, eyes/lashes, nostrils, lips, beauty marks). */
  features: 4.5,
  outside: 2.5,
  /** From here on a place under an eye reads as olive: seen at 200 % on six pairs of eyes. */
  greener: 2,
  shape: 0.06,
  /** Untouched clean faces: nothing visible changes. */
  cleanBroad: 2.5,
  cleanSpot: 4.8,
} as const;

/** How much lighter (L*) than the untouched photo the skin under an eye may be before that counts as harm. */
const OWN_HOLLOW = 5;

const quantile = (values: number[], q: number): number => {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.max(0, Math.floor(q * (values.length - 1))))]!;
};

function boxBlur3(planes: readonly [Float32Array, Float32Array, Float32Array], w: number, h: number, radius: number): [Float32Array, Float32Array, Float32Array] {
  const r = Math.max(0, Math.round(radius));
  return [
    boxBlurPlane(planes[0], w, h, r, 2),
    boxBlurPlane(planes[1], w, h, r, 2),
    boxBlurPlane(planes[2], w, h, r, 2),
  ];
}

function downsampleTo(photo: HandPhoto, targetW: number, targetH: number): HandPhoto {
  if (photo.width === targetW && photo.height === targetH) return photo;
  const src = new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
  const down = downsamplePixelBuffer({ width: photo.width, height: photo.height, data: src }, Math.max(targetW, targetH));
  return { width: down.width, height: down.height, data: new Uint8ClampedArray(down.data.buffer, down.data.byteOffset, down.data.byteLength) };
}

function readLabPlanes(photo: HandPhoto, box: PixelBox, step: number): { w: number; h: number; lab: [Float32Array, Float32Array, Float32Array] } {
  const w = Math.max(1, Math.floor((box.x1 - box.x0) / step)), h = Math.max(1, Math.floor((box.y1 - box.y0) / step));
  const L = new Float32Array(w * h), A = new Float32Array(w * h), B = new Float32Array(w * h), tmp = new Float64Array(3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < step; v += 1) for (let u = 0; u < step; u += 1) {
      const px = Math.min(photo.width - 1, box.x0 + x * step + u);
      const py = Math.min(photo.height - 1, box.y0 + y * step + v);
      const p = (py * photo.width + px) * 4;
      r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!;
    }
    const n = step * step;
    srgb8ToLabInto(r / n, g / n, b / n, tmp);
    const i = y * w + x;
    L[i] = tmp[0]!; A[i] = tmp[1]!; B[i] = tmp[2]!;
  }
  return { w, h, lab: [L, A, B] };
}

const labDist = (l0: number, a0: number, b0: number, l1: number, a1: number, b1: number) =>
  Math.abs(l0 - l1) < 1e-4 && Math.abs(a0 - a1) < 1e-4 && Math.abs(b0 - b1) < 1e-4
    ? 0
    : deltaE2000Lab({ l: l0, a: a0, b: b0 }, { l: l1, a: a1, b: b1 });

/**
 * Whether lifting the shade under an eye changed the color of the skin there. Shade alone lowers a* and b* too, so every
 * color is compared at the light the result has. A ring may lose its blue or purple down to the color of the cheek below
 * it; skin that is not bluer than that cheek, a warm lid for one, has to stay as it was in the clean photo.
 */
function colorUnderEyes(one: FaceCase, truth: HandPhoto, before: HandPhoto, result: HandPhoto, faceWidth: number): { greener: number; yellower: number } {
  const { width, height } = result, lm = FACES[one.photo];
  const arcs = one.detail === 'left-under-eye' ? [lm.underEyes[0]] : one.detail === 'right-under-eye' ? [lm.underEyes[1]] : lm.underEyes;
  const greener: number[] = [], yellower: number[] = [], here = new Float64Array(3), was = new Float64Array(3), cheek = new Float64Array(3);
  const labAt = (color: readonly number[], light: number, out: Float64Array) => {
    const by = light / Math.max(1e-5, linearLuma709(color[0]!, color[1]!, color[2]!));
    const [r, g, b] = color.map((value) => 255 * linearToSrgbChannel(Math.min(1, value * by))) as [number, number, number];
    srgb8ToLabInto(r, g, b, out);
  };
  for (const arc of arcs) {
    const line = arc.map(([x, y]) => [x * width, y * height] as const), first = line[0]!, last = line.at(-1)!;
    const x0 = Math.max(0, Math.floor(first[0] - faceWidth * 0.03)), x1 = Math.min(width, Math.ceil(last[0] + faceWidth * 0.03));
    const y0 = Math.max(0, Math.floor(Math.min(...line.map(([, y]) => y)) - faceWidth * 0.06)), y1 = Math.min(height, Math.ceil(Math.max(...line.map(([, y]) => y)) + faceWidth * 0.12));
    const step = Math.max(1, Math.round((x1 - x0) / 260)), w = Math.floor((x1 - x0) / step), h = Math.floor((y1 - y0) / step), soft = Math.max(1, Math.round(faceWidth * 0.005 / step));
    const planesOf = (photo: HandPhoto) => [0, 1, 2].map((c) => {
      const plane = new Float32Array(w * h);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        let sum = 0;
        for (let v = 0; v < step; v += 1) for (let u = 0; u < step; u += 1) sum += LINEAR[photo.data[((y0 + y * step + v) * width + x0 + x * step + u) * 4 + c]!]!;
        plane[y * w + x] = sum / step ** 2;
      }
      return boxBlurPlane(plane, w, h, soft, 2);
    });
    const [clean, old, now] = [truth, before, result].map(planesOf) as [Float32Array[], Float32Array[], Float32Array[]];
    const at = (planes: Float32Array[], i: number) => planes.map((plane) => plane[i]!);
    // The cheek right below: from just under the ring to a little further down, softened along the line.
    const belowOf = (x: number): number[] => {
      const sum = [0, 0, 0], reach = Math.round(faceWidth * 0.03 / step);
      let count = 0;
      for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u += 2) {
        const px = Math.min(last[0], Math.max(first[0], x0 + u * step)), k = line.findIndex(([lx], n) => n > 0 && px <= lx), a = line[Math.max(0, k - 1)]!, b = line[Math.max(1, k)]!;
        const middle = a[1] + (b[1] - a[1]) * (px - a[0]) / Math.max(1, b[0] - a[0]);
        for (let v = Math.round((middle + faceWidth * 0.055 - y0) / step); v < Math.min(h, (middle + faceWidth * 0.1 - y0) / step); v += 2) { count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += clean[c]![v * w + u]!; }
      }
      return sum.map((value) => value / Math.max(1, count));
    };
    for (let x = 0; x < w; x += 1) {
      const below = belowOf(x);
      for (let y = 0; y < h; y += 1) {
        const i = y * w + x, color = at(now, i), light = linearLuma709(color[0]!, color[1]!, color[2]!);
        labAt(color, light, here);
        const start = at(old, i);
        labAt(start, linearLuma709(start[0]!, start[1]!, start[2]!), was);
        if (labDist(here[0]!, here[1]!, here[2]!, was[0]!, was[1]!, was[2]!) < 1) continue;
        labAt(at(clean, i), light, was);
        labAt(below, light, cheek);
        const blue = Math.min(1, Math.max(0, (cheek[2]! - was[2]!) / 4));
        greener.push(was[1]! + (Math.min(was[1]!, cheek[1]!) - was[1]!) * blue - here[1]!);
        yellower.push(here[2]! - Math.max(was[2]!, cheek[2]!));
      }
    }
  }
  return { greener: Math.max(0, quantile(greener, 0.95)), yellower: Math.max(0, quantile(yellower, 0.95)) };
}

/**
 * Measures `result` against `scene`'s truth and damaged photos.
 * When `beforeRead` is supplied (browser readback taken right before running the tool, at the exact same dimensions
 * as `result`), unchanged-area checks (`features`, `halo`, `outside`, `shape`, `clean*`) compare against `beforeRead`
 * so JPEG encoding and GPU downsampling contribute zero measurement noise.
 */
export function measureFace(
  one: FaceCase,
  scene: FaceScene,
  result: HandPhoto,
  beforeRead?: HandPhoto,
): FaceMetrics {
  const { faultMask, faultBox: origFaultBox, faceWidthPx: origFaceW, faceBox: origFaceBox } = scene;
  const lm = FACES[one.photo];
  const rw = result.width, rh = result.height;
  const sx = rw / scene.truth.width, sy = rh / scene.truth.height;
  const isClean = one.kind === 'clean';
  const faceWidthPx = origFaceW * sx;

  // Put truth and damaged onto result's exact pixel grid so subpixel shifts never skew ΔE or pores.
  const truth = isClean && beforeRead ? beforeRead : downsampleTo(scene.truth, rw, rh);
  const damaged = beforeRead ?? downsampleTo(scene.damaged, rw, rh);
  const refUnchanged = beforeRead ?? truth;
  const scaleBox = (b: PixelBox): PixelBox => ({
    x0: Math.max(0, Math.floor(b.x0 * sx)), y0: Math.max(0, Math.floor(b.y0 * sy)),
    x1: Math.min(rw, Math.ceil(b.x1 * sx)), y1: Math.min(rh, Math.ceil(b.y1 * sy)),
  });
  const faceBox = scaleBox(origFaceBox);
  const faultBox = scaleBox(origFaultBox);

  const origFbw = origFaultBox.x1 - origFaultBox.x0;
  const faultAt = (rx: number, ry: number): number => {
    if (isClean || origFbw <= 0) return 0;
    const ox = Math.floor((rx + 0.5) / sx), oy = Math.floor((ry + 0.5) / sy);
    if (ox < origFaultBox.x0 || ox >= origFaultBox.x1 || oy < origFaultBox.y0 || oy >= origFaultBox.y1) return 0;
    return faultMask[(oy - origFaultBox.y0) * origFbw + (ox - origFaultBox.x0)]!;
  };

  // Downsample step for face-wide Lab metrics so 2400px measures in ~150 ms.
  const faceW = faceBox.x1 - faceBox.x0, faceH = faceBox.y1 - faceBox.y0;
  const step = Math.max(1, Math.round(Math.max(faceW, faceH) / 640));
  const truthFace = readLabPlanes(truth, faceBox, step);
  const unchangedFace = refUnchanged === truth ? truthFace : readLabPlanes(refUnchanged, faceBox, step);
  const resFace = readLabPlanes(result, faceBox, step);
  const { w: fw, h: fh } = truthFace;

  const smoothR = Math.max(1, Math.round((faceWidthPx * 0.004) / step));
  const truthSm = boxBlur3(truthFace.lab, fw, fh, smoothR);
  const unchangedSm = refUnchanged === truth ? truthSm : boxBlur3(unchangedFace.lab, fw, fh, smoothR);
  const resSm = boxBlur3(resFace.lab, fw, fh, smoothR);

  // 1. Fault removal & halo (at full result resolution inside faultBox padded for halo).
  let faultBefore = 0, faultAfter = 0, faultPeak = 0, halo = 0;
  if (!isClean && faultBox.x1 > faultBox.x0) {
    const pad = Math.max(8, Math.round(faceWidthPx * 0.035));
    const evalBox: PixelBox = {
      x0: Math.max(0, faultBox.x0 - pad), y0: Math.max(0, faultBox.y0 - pad),
      x1: Math.min(rw, faultBox.x1 + pad), y1: Math.min(rh, faultBox.y1 + pad),
    };
    const fStep = one.kind === 'scratch' || (one.kind === 'pimple' && one.detail === 'small')
      ? 1
      : Math.max(1, Math.round(Math.max(evalBox.x1 - evalBox.x0, evalBox.y1 - evalBox.y0) / 360));
    const tF = readLabPlanes(truth, evalBox, fStep);
    const dF = readLabPlanes(damaged, evalBox, fStep);
    const uF = refUnchanged === damaged ? dF : readLabPlanes(refUnchanged, evalBox, fStep);
    const rF = readLabPlanes(result, evalBox, fStep);
    // A scratch is finer than a blotch, but on a large photo it is still many pixels wide, and pores that were built anew are no remnant of it.
    const fBlur = one.kind === 'scratch' ? Math.round(faceWidthPx * 0.001) : Math.max(1, Math.round((faceWidthPx * 0.003) / fStep));
    const tSm = boxBlur3(tF.lab, tF.w, tF.h, fBlur);
    const dSm = boxBlur3(dF.lab, dF.w, dF.h, fBlur);
    const uSm = refUnchanged === damaged ? dSm : boxBlur3(uF.lab, uF.w, uF.h, fBlur);
    const rSm = boxBlur3(rF.lab, rF.w, rF.h, fBlur);
    let wSum = 0, beforeSum = 0, afterSum = 0;
    const coreDiffs: number[] = [], ringDiffs: number[] = [];
    for (let y = 0; y < tF.h; y += 1) for (let x = 0; x < tF.w; x += 1) {
      const rx = evalBox.x0 + x * fStep + (fStep >> 1), ry = evalBox.y0 + y * fStep + (fStep >> 1);
      const m = faultAt(rx, ry);
      const i = y * tF.w + x;
      if (m > 0.15) {
        const deDam = labDist(tSm[0][i]!, tSm[1][i]!, tSm[2][i]!, dSm[0][i]!, dSm[1][i]!, dSm[2][i]!);
        // Lifting a dark ring lifts the eye's own hollow a little too. Lighter by that little is no shadow left; anything beyond it counts.
        const lift = one.kind === 'dark-rings' ? Math.min(OWN_HOLLOW, Math.max(0, rSm[0][i]! - tSm[0][i]!)) : 0;
        const deRes = labDist(tSm[0][i]! + lift, tSm[1][i]!, tSm[2][i]!, rSm[0][i]!, rSm[1][i]!, rSm[2][i]!);
        wSum += m; beforeSum += m * deDam; afterSum += m * deRes;
        if (m > 0.3) coreDiffs.push(deRes);
      } else if (m < 0.02) {
        ringDiffs.push(labDist(uSm[0][i]!, uSm[1][i]!, uSm[2][i]!, rSm[0][i]!, rSm[1][i]!, rSm[2][i]!));
      }
    }
    faultBefore = wSum > 0 ? beforeSum / wSum : 0;
    faultAfter = wSum > 0 ? afterSum / wSum : 0;
    faultPeak = quantile(coreDiffs, 0.95);
    halo = quantile(ringDiffs, 0.95);
  }
  const leftShare = faultBefore > 1e-3 ? faultAfter / faultBefore : 0;

  // 2. Protected features (brows, eyes/lashes, nostrils, lips, natural freckles/beard), excluding any drawn fault overlap.
  let features = 0, worstFeature = 'none';
  const featureBoxPixels = (fb: FracBox): PixelBox => ({
    x0: Math.max(0, Math.floor(fb[0] * rw)), y0: Math.max(0, Math.floor(fb[1] * rh)),
    x1: Math.min(rw, Math.ceil(fb[2] * rw)), y1: Math.min(rh, Math.ceil(fb[3] * rh)),
  });
  for (const [name, fb] of Object.entries(lm.features)) {
    const b = featureBoxPixels(fb);
    const pStep = Math.max(1, Math.round(Math.max(b.x1 - b.x0, b.y1 - b.y0) / 160));
    const uB = readLabPlanes(refUnchanged, b, pStep), rB = readLabPlanes(result, b, pStep);
    const diffs: number[] = [];
    for (let y = 0; y < uB.h; y += 1) for (let x = 0; x < uB.w; x += 1) {
      const rx = b.x0 + x * pStep, ry = b.y0 + y * pStep;
      if (faultAt(rx, ry) > 0.03) continue;
      const i = y * uB.w + x;
      diffs.push(labDist(uB.lab[0][i]!, uB.lab[1][i]!, uB.lab[2][i]!, rB.lab[0][i]!, rB.lab[1][i]!, rB.lab[2][i]!));
    }
    const p95 = quantile(diffs, 0.95);
    if (p95 > features) { features = p95; worstFeature = name; }
  }

  // 3. Pores / fine texture at full result resolution over the fault/edited zone.
  const poreBox = !isClean && one.tool !== 'smooth-skin' && faultBox.x1 > faultBox.x0 ? faultBox : faceBox;
  const pw = Math.max(1, poreBox.x1 - poreBox.x0), ph = Math.max(1, poreBox.y1 - poreBox.y0);
  const lumaOf = (photo: HandPhoto) => {
    const out = new Float32Array(pw * ph);
    for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) {
      const p = ((poreBox.y0 + y) * photo.width + poreBox.x0 + x) * 4;
      out[y * pw + x] = 0.299 * photo.data[p]! + 0.587 * photo.data[p + 1]! + 0.114 * photo.data[p + 2]!;
    }
    return out;
  };
  const lTruth = lumaOf(truth), lRes = lumaOf(result), lDam = lumaOf(damaged);
  const fineR = Math.max(1, Math.round(faceWidthPx * 0.003));
  const lTruthSm = boxBlurPlane(lTruth, pw, ph, fineR, 2), lResSm = boxBlurPlane(lRes, pw, ph, fineR, 2);
  const tile = Math.max(10, Math.round(faceWidthPx * 0.04));
  const poreRatios: number[] = [];
  for (let ty = 0; ty + tile <= ph; ty += tile) for (let tx = 0; tx + tile <= pw; tx += tile) {
    let e0 = 0, e1 = 0, ch = 0, n = 0;
    for (let y = ty; y < ty + tile; y += 1) for (let x = tx; x < tx + tile; x += 1) {
      const i = y * pw + x;
      const g0 = lTruth[i]! - lTruthSm[i]!, g1 = lRes[i]! - lResSm[i]!;
      e0 += g0 * g0; e1 += g1 * g1;
      ch += Math.abs(lRes[i]! - lDam[i]!);
      n += 1;
    }
    const rms0 = Math.sqrt(e0 / n), rms1 = Math.sqrt(e1 / n);
    if (rms0 > 1.2 && (ch / n > 0.6 || !isClean)) {
      poreRatios.push(Math.log2((rms1 + 0.6) / (rms0 + 0.6)));
    }
  }
  const poresLost = poreRatios.length ? quantile(poreRatios, 0.5) : 0;
  const poresWorst = poreRatios.length ? quantile(poreRatios, 0.1) : 0;

  // 4. Grayness (chroma drop on changed skin) & clean-face metrics & structural shape preservation.
  let graySum = 0, grayN = 0;
  const faceDiffs: number[] = [];
  // A real pimple of the untouched photo that is healed is no harm done.
  const blemishes = isClean ? (FACES[one.photo].blemishes ?? []).map(([x, y, r]) => [x * rw, y * rh, r * faceWidthPx] as const) : [];
  const onBlemish = (x: number, y: number) => blemishes.some(([bx, by, r]) => Math.hypot(faceBox.x0 + x * step - bx, faceBox.y0 + y * step - by) < r);
  const dFace = isClean ? unchangedFace : readLabPlanes(damaged, faceBox, step);
  const dSm = isClean ? unchangedSm : boxBlur3(dFace.lab, fw, fh, smoothR);
  for (let i = 0; i < fw * fh; i += 1) {
    const deClean = labDist(unchangedSm[0][i]!, unchangedSm[1][i]!, unchangedSm[2][i]!, resSm[0][i]!, resSm[1][i]!, resSm[2][i]!);
    if (!blemishes.length || !onBlemish(i % fw, Math.floor(i / fw))) faceDiffs.push(deClean);
    const moved = labDist(dSm[0][i]!, dSm[1][i]!, dSm[2][i]!, resSm[0][i]!, resSm[1][i]!, resSm[2][i]!);
    if (moved > 1.2) {
      const cTruth = Math.hypot(truthSm[1][i]!, truthSm[2][i]!);
      const cRes = Math.hypot(resSm[1][i]!, resSm[2][i]!);
      if (cTruth > 6) { graySum += cTruth - cRes; grayN += 1; }
    }
  }
  const gray = grayN > 20 ? Math.max(0, graySum / grayN) : 0;
  const cleanBroad = isClean ? quantile(faceDiffs, 0.99) : 0;

  // Localized false-removal spot check on clean faces via 2D prefix sum (O(fw*fh), <1 ms).
  let cleanSpot = 0;
  if (isClean) {
    const rawDe = new Float64Array((fw + 1) * (fh + 1));
    for (let y = 0; y < fh; y += 1) {
      let rowSum = 0;
      for (let x = 0; x < fw; x += 1) {
        const i = y * fw + x;
        rowSum += labDist(unchangedFace.lab[0][i]!, unchangedFace.lab[1][i]!, unchangedFace.lab[2][i]!, resFace.lab[0][i]!, resFace.lab[1][i]!, resFace.lab[2][i]!);
        rawDe[(y + 1) * (fw + 1) + (x + 1)] = rawDe[y * (fw + 1) + (x + 1)]! + rowSum;
      }
    }
    const sTile = Math.max(4, Math.round((faceWidthPx * 0.018) / step)), inv = 1 / (sTile * sTile);
    for (let ty = 0; ty + sTile <= fh; ty += Math.max(2, sTile >> 1)) {
      const r0 = ty * (fw + 1), r1 = (ty + sTile) * (fw + 1);
      for (let tx = 0; tx + sTile <= fw; tx += Math.max(2, sTile >> 1)) {
        if (blemishes.length && onBlemish(tx + sTile / 2, ty + sTile / 2)) continue;
        const sum = rawDe[r1 + tx + sTile]! - rawDe[r0 + tx + sTile]! - rawDe[r1 + tx]! + rawDe[r0 + tx]!;
        const m = sum * inv;
        if (m > cleanSpot) cleanSpot = m;
      }
    }
  }

  // 5. Structural shape preservation: correlation of luminance gradients across the face (outside the fault).
  let gDot = 0, g0Sq = 0, g1Sq = 0;
  for (let y = 1; y < fh - 1; y += 1) for (let x = 1; x < fw - 1; x += 1) {
    const rx = faceBox.x0 + x * step, ry = faceBox.y0 + y * step;
    if (faultAt(rx, ry) > 0.05) continue;
    const i = y * fw + x;
    const gx0 = unchangedFace.lab[0][i + 1]! - unchangedFace.lab[0][i - 1]!, gy0 = unchangedFace.lab[0][i + fw]! - unchangedFace.lab[0][i - fw]!;
    const gx1 = resFace.lab[0][i + 1]! - resFace.lab[0][i - 1]!, gy1 = resFace.lab[0][i + fw]! - resFace.lab[0][i - fw]!;
    gDot += gx0 * gx1 + gy0 * gy1;
    g0Sq += gx0 * gx0 + gy0 * gy0;
    g1Sq += gx1 * gx1 + gy1 * gy1;
  }
  const shape = g0Sq > 1e-3 && g1Sq > 1e-3 ? Math.max(0, 1 - gDot / Math.sqrt(g0Sq * g1Sq)) : 0;

  // 6. Outside-face change (stray edits on hair/background/clothes; neck directly below the face is allowed to be skin).
  const outDiffs: number[] = [];
  const oStep = Math.max(3, Math.round(Math.max(rw, rh) / 300));
  const padX = Math.round(faceWidthPx * 0.25), padY = Math.round(faceWidthPx * 0.25);
  const tTmp = new Float64Array(3), rTmp = new Float64Array(3);
  for (let y = 0; y < rh; y += oStep) for (let x = 0; x < rw; x += oStep) {
    const inHead = x >= faceBox.x0 - padX && x < faceBox.x1 + padX && y >= faceBox.y0 - padY && y < faceBox.y1 + padY;
    const inNeck = x >= faceBox.x0 && x < faceBox.x1 && y >= faceBox.y1 && y < faceBox.y1 + faceWidthPx * 0.65;
    if (inHead || inNeck) continue;
    const p = (y * rw + x) * 4;
    srgb8ToLabInto(refUnchanged.data[p]!, refUnchanged.data[p + 1]!, refUnchanged.data[p + 2]!, tTmp);
    srgb8ToLabInto(result.data[p]!, result.data[p + 1]!, result.data[p + 2]!, rTmp);
    outDiffs.push(labDist(tTmp[0]!, tTmp[1]!, tTmp[2]!, rTmp[0]!, rTmp[1]!, rTmp[2]!));
  }
  const outside = quantile(outDiffs, 0.99);
  const { greener, yellower } = one.kind === 'dark-rings' ? colorUnderEyes(one, truth, damaged, result, faceWidthPx) : { greener: 0, yellower: 0 };

  return {
    faultBefore, faultAfter, leftShare, faultPeak, halo, poresLost, poresWorst,
    gray, features, worstFeature, outside, shape, cleanBroad, cleanSpot, greener, yellower,
  };
}

/** First plain-English reason a person would complain, or null when the result is right. */
export function complaintOf(one: FaceCase, m: FaceMetrics): string | null {
  if (one.kind === 'clean') {
    if (m.features > FACE_BAR.features) return `changed ${m.worstFeature} (${m.features.toFixed(1)})`;
    if (m.cleanSpot > FACE_BAR.cleanSpot) return `false removal on clean face (${m.cleanSpot.toFixed(1)})`;
    if (m.cleanBroad > FACE_BAR.cleanBroad) return `changed clean skin (${m.cleanBroad.toFixed(1)})`;
    if (m.poresLost < FACE_BAR.poresLost) return `wax/blur on clean skin (${m.poresLost.toFixed(2)})`;
    if (m.gray > FACE_BAR.gray) return `grayed clean skin (${m.gray.toFixed(1)})`;
    if (m.shape > FACE_BAR.shape) return `changed face shape (${m.shape.toFixed(3)})`;
    if (m.outside > FACE_BAR.outside) return `changed outside face (${m.outside.toFixed(1)})`;
    return null;
  }
  if (m.leftShare > FACE_BAR.leftShare && m.faultAfter > FACE_BAR.faultAfter) {
    return `fault still visible (${Math.round(m.leftShare * 100)}% left, dE ${m.faultAfter.toFixed(1)})`;
  }
  if (m.faultPeak > FACE_BAR.faultPeak) return `fault remnant left (peak ${m.faultPeak.toFixed(1)})`;
  if (m.features > FACE_BAR.features) return `damaged ${m.worstFeature} (${m.features.toFixed(1)})`;
  if (m.poresLost < FACE_BAR.poresLost || m.poresWorst < FACE_BAR.poresWorst) {
    return `wax/blur (pores ${m.poresLost.toFixed(2)}, worst ${m.poresWorst.toFixed(2)})`;
  }
  if (m.gray > FACE_BAR.gray) return `skin turned gray (${m.gray.toFixed(1)})`;
  if (m.greener >= FACE_BAR.greener) return `skin under the eye turned green (${m.greener.toFixed(1)})`;
  if (m.halo > FACE_BAR.halo) return `halo/seam around repair (${m.halo.toFixed(1)})`;
  if (m.shape > FACE_BAR.shape) return `changed face shape (${m.shape.toFixed(3)})`;
  if (m.outside > FACE_BAR.outside) return `changed outside face (${m.outside.toFixed(1)})`;
  return null;
}
