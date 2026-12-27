/**
 * Ground-truth panorama measurement for `scripts/score/panorama.ts`.
 * Registers the stitched output `O` back onto the starting photo `S` in the same projection (`cylindrical` or `planar`),
 * renders the ideal matched reference `T`, and measures:
 * - `seamBand`, `seamJump`, `seamSharp`: visible seams & vignetting/WB/exposure bands (CIE Lab / OKLab units)
 * - `doubled`: doubled / ghosted edges along seams (plus moving-object doubling)
 * - `bendPct`, `tiltDeg`: straight-line bending (% of image) and horizon tilt (degrees)
 * - `tearPx`, `badFrac`, `emptyFrac`, `moverSliced`: tearing, misalignment jumps, empty corners, sliced moving objects
 * - `kept`: share of the largest possible inscribed rectangle preserved after trim (must be >= 0.90)
 */
import { solveLinearSystem } from '@/lib/linearSystem';
import { rodrigues, type Mat3 } from '@/lib/panorama/panoramaGeometry';
import { loadHandImage } from '../hand/io';
import { LIN_LUT, mat3Mul, sampleLinearBilinear, SRGB_TO_LIN, type GroundTruthWorld } from './panoramaShoot';
import { fileOf } from './runInApp';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface PanoramaMetrics {
  readonly projection: 'cylindrical' | 'planar';
  readonly alike: number;
  readonly seamBand: number;
  readonly seamJump: number;
  readonly seamSharp: number;
  readonly doubled: number;
  readonly bendPct: number;
  readonly tiltDeg: number;
  readonly tearPx: number;
  readonly badFrac: number;
  readonly emptyFrac: number;
  readonly kept: number;
  readonly moverPresenceA: number | null;
  readonly moverPresenceB: number | null;
  readonly moverDoubled: boolean;
  readonly moverSliced: boolean;
}

export interface MeasuredPanorama {
  readonly metrics: PanoramaMetrics;
  /** Side-by-side / stacked visual inspection JPEG buffer (top: ideal reference T, bottom: stitched output O, plus Lab diff strip). */
  readonly sheet?: RgbaImage;
}

/** Perceptual OKLab * 100 (1 unit ~= 1 JND) from sRGB bytes `[0..255]`. */
function srgbToOklab100(r8: number, g8: number, b8: number): readonly [number, number, number] {
  const r = SRGB_TO_LIN[r8]!;
  const g = SRGB_TO_LIN[g8]!;
  const b = SRGB_TO_LIN[b8]!;
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  const L = (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s) * 100;
  const a = (1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) * 100;
  const bk = (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) * 100;
  return [L, a, bk];
}

function blurBox(src: Float32Array, w: number, h: number, reach: number): Float32Array {
  const run = (from: Float32Array, bw: number, bh: number) => {
    const to = new Float32Array(from.length);
    for (let y = 0; y < bh; y += 1) {
      let sum = 0, count = 0;
      const row = y * bw;
      for (let x = -reach; x < bw; x += 1) {
        if (x + reach < bw) { sum += from[row + x + reach]!; count += 1; }
        if (x - reach - 1 >= 0) { sum -= from[row + x - reach - 1]!; count -= 1; }
        if (x >= 0) to[x * bh + y] = sum / count;
      }
    }
    return to;
  };
  return run(run(src, w, h), h, w);
}

interface Plane {
  readonly width: number;
  readonly height: number;
  readonly values: Float32Array;
}

/** Local-contrast normalized luminance plane (invariant to exposure, WB, and vignetting). */
function contrastPlane(img: RgbaImage, maxEdge: number): Plane {
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * scale));
  const h = Math.max(8, Math.round(img.height * scale));
  const sums = new Float64Array(w * h);
  const counts = new Float64Array(w * h);
  for (let y = 0; y < img.height; y += 1) {
    // Map pixel centers `(x + 0.5, y + 0.5)` so non-integer downscales stay unbiased on odd and even dimensions alike.
    const dy = Math.min(h - 1, Math.floor(((y + 0.5) * h) / img.height));
    const row = y * img.width;
    for (let x = 0; x < img.width; x += 1) {
      const dx = Math.min(w - 1, Math.floor(((x + 0.5) * w) / img.width));
      const p = (row + x) * 4;
      const at = dy * w + dx;
      sums[at] = sums[at]! + (0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!);
      counts[at] = counts[at]! + 1;
    }
  }
  const small = Float32Array.from(sums, (s, i) => s / Math.max(1, counts[i]!));
  const wide = Math.max(3, Math.round(Math.max(w, h) / 14));
  const across = blurBox(small, w, h, wide);
  const values = new Float32Array(w * h);
  const spread = new Float32Array(w * h);
  for (let i = 0; i < values.length; i += 1) {
    const v = small[i]! - across[i]!;
    values[i] = v;
    spread[i] = v * v;
  }
  const power = blurBox(spread, w, h, wide);
  for (let i = 0; i < values.length; i += 1) values[i] = values[i]! / Math.sqrt(power[i]! + 12);
  return { width: w, height: h, values: blurBox(values, w, h, 1) };
}

function samplePlane(p: Plane, x: number, y: number): number {
  const lx = Math.floor(x), ty = Math.floor(y);
  const fx = x - lx, fy = y - ty;
  const idx = ty * p.width + lx;
  const v = p.values;
  return (v[idx]! * (1 - fx) + v[idx + 1]! * fx) * (1 - fy) + (v[idx + p.width]! * (1 - fx) + v[idx + p.width + 1]! * fx) * fy;
}

/** Global alignment parameters in normalized output units (`fNorm = fOut / outW`, `cxNorm = cx / outW`, `cyNorm = cy / outH`). */
interface AlignFit {
  readonly proj: 'cylindrical' | 'planar';
  readonly fNorm: number;
  readonly cxNorm: number;
  readonly cyNorm: number;
  readonly pitch: number;
  readonly roll: number;
  readonly yaw: number;
  readonly alike: number;
}

function buildRotation(yaw: number, pitch: number, roll: number): Mat3 {
  return mat3Mul(rodrigues(0, yaw, 0), mat3Mul(rodrigues(pitch, 0, 0), rodrigues(0, 0, roll)));
}

function projectToSrc(
  proj: 'cylindrical' | 'planar',
  px: number,
  py: number,
  outW: number,
  outH: number,
  fNorm: number,
  cxNorm: number,
  cyNorm: number,
  R: Mat3,
  world: GroundTruthWorld,
  srcPlaneW: number,
  srcPlaneH: number,
  excludeMoving = false,
): readonly [number, number] | null {
  const f = fNorm * outW;
  if (f < 10) return null;
  const rx = (px + 0.5 - cxNorm * outW) / f;
  const ry = (py + 0.5 - cyNorm * outH) / f;
  let ox: number, oy: number, oz: number;
  if (proj === 'cylindrical') {
    if (Math.abs(rx) > Math.PI * 0.99) return null;
    ox = Math.sin(rx);
    oy = ry;
    oz = Math.cos(rx);
  } else {
    ox = rx;
    oy = ry;
    oz = 1;
  }
  const wx = R[0] * ox + R[1] * oy + R[2] * oz;
  const wy = R[3] * ox + R[4] * oy + R[5] * oz;
  const wz = R[6] * ox + R[7] * oy + R[8] * oz;
  const horiz = Math.hypot(wx, wz);
  if (horiz < 1e-6) return null;
  const theta = Math.atan2(wx, wz);
  const ySlope = wy / horiz;
  if (excludeMoving && world.moving) {
    const m = world.moving;
    const rA = ((theta - m.thetaA) / (m.halfTheta * 1.3)) ** 2 + ((ySlope - m.yA) / (m.halfY * 1.3)) ** 2;
    const rB = ((theta - m.thetaB) / (m.halfTheta * 1.3)) ** 2 + ((ySlope - m.yB) / (m.halfY * 1.3)) ** 2;
    if (rA < 1 || rB < 1) return null;
  }
  const uFull = world.srcWidth * 0.5 + (theta - world.midTheta) * world.worldFocal;
  const vFull = world.srcHeight * 0.5 + (ySlope - world.midY) * world.worldFocal;
  const u = ((uFull + 0.5) / world.srcWidth) * srcPlaneW - 0.5;
  const v = ((vFull + 0.5) / world.srcHeight) * srcPlaneH - 0.5;
  if (!(u >= 1 && v >= 1 && u < srcPlaneW - 2 && v < srcPlaneH - 2)) return null;
  return [u, v];
}

function refineAlign(
  outP: Plane,
  srcP: Plane,
  world: GroundTruthWorld,
  start: AlignFit,
  rounds: number,
  unlockYaw = false,
): AlignFit {
  const nParams = start.proj === 'planar' && unlockYaw ? 6 : 5;
  let params = [start.fNorm, start.cxNorm, start.cyNorm, start.pitch, start.roll, start.yaw];
  const step = outP.width <= 260 ? 1 : 2;

  const evalAlike = (p: readonly number[]): number => {
    const R = buildRotation(p[5]!, p[3]!, p[4]!);
    let n = 0, all = 0, ab = 0, aa = 0, bb = 0;
    for (let y = 1; y < outP.height - 1; y += step) {
      for (let x = 1; x < outP.width - 1; x += step) {
        all += 1;
        const uv = projectToSrc(start.proj, x, y, outP.width, outP.height, p[0]!, p[1]!, p[2]!, R, world, srcP.width, srcP.height, true);
        if (!uv) continue;
        const o = outP.values[y * outP.width + x]!;
        const s = samplePlane(srcP, uv[0], uv[1]);
        n += 1; ab += o * s; aa += o * o; bb += s * s;
      }
    }
    return n < all * 0.45 ? -1 : ab / Math.sqrt(aa * bb + 1e-9);
  };

  let bestAlike = evalAlike(params);
  if (rounds === 0) return { ...start, alike: bestAlike };

  const eps = [1e-4, 1e-4, 1e-4, 1e-4, 1e-4, 1e-4];
  let damp = 1e-3;
  const ATA = new Float64Array(nParams * nParams);
  const ATb = new Float64Array(nParams);
  const jac = new Float64Array(nParams);

  for (let round = 0; round < rounds; round += 1) {
    ATA.fill(0);
    ATb.fill(0);
    const R0 = buildRotation(params[5]!, params[3]!, params[4]!);
    const Rpert = Array.from({ length: nParams }, (_, k) => {
      const q = params.slice();
      q[k] = q[k]! + eps[k]!;
      return { q, R: buildRotation(q[5]!, q[3]!, q[4]!) };
    });

    for (let y = 1; y < outP.height - 1; y += step) {
      for (let x = 1; x < outP.width - 1; x += step) {
        const uv0 = projectToSrc(start.proj, x, y, outP.width, outP.height, params[0]!, params[1]!, params[2]!, R0, world, srcP.width, srcP.height, true);
        if (!uv0) continue;
        const o = outP.values[y * outP.width + x]!;
        const s0 = samplePlane(srcP, uv0[0], uv0[1]);
        const diff = o - s0;
        let ok = true;
        for (let k = 0; k < nParams; k += 1) {
          const { q, R } = Rpert[k]!;
          const uvk = projectToSrc(start.proj, x, y, outP.width, outP.height, q[0]!, q[1]!, q[2]!, R, world, srcP.width, srcP.height, true);
          if (!uvk) { ok = false; break; }
          jac[k] = (samplePlane(srcP, uvk[0], uvk[1]) - s0) / eps[k]!;
        }
        if (!ok) continue;
        const wt = 1 / (1 + diff * diff);
        for (let r = 0; r < nParams; r += 1) {
          const jr = jac[r]!;
          ATb[r] = ATb[r]! + wt * jr * diff;
          const off = r * nParams;
          for (let c = r; c < nParams; c += 1) ATA[off + c] = ATA[off + c]! + wt * jr * jac[c]!;
        }
      }
    }
    for (let r = 0; r < nParams; r += 1) {
      for (let c = 0; c < r; c += 1) ATA[r * nParams + c] = ATA[c * nParams + r]!;
      ATA[r * nParams + r] = ATA[r * nParams + r]! * (1 + damp) + 1e-6;
    }

    const delta = solveLinearSystem(ATA, ATb, nParams);
    if (!delta) break;
    const cand = params.slice();
    const maxD = [0.25, 0.15, 0.15, 0.12, 0.12, 0.12];
    for (let k = 0; k < nParams; k += 1) {
      cand[k] = cand[k]! + Math.max(-maxD[k]!, Math.min(maxD[k]!, delta[k]!));
    }
    cand[0] = Math.max(0.15, Math.min(6, cand[0]!));
    const alike = evalAlike(cand);
    if (alike > bestAlike) {
      const gained = alike - bestAlike;
      params = cand;
      bestAlike = alike;
      damp = Math.max(1e-6, damp * 0.3);
      if (gained < 1e-6) break;
    } else {
      damp = Math.min(1e5, damp * 6);
      if (damp >= 1e5) break;
    }
  }
  return { proj: start.proj, fNorm: params[0]!, cxNorm: params[1]!, cyNorm: params[2]!, pitch: params[3]!, roll: params[4]!, yaw: params[5]!, alike: bestAlike };
}

function alignToGroundTruth(outImg: RgbaImage, srcImg: RgbaImage, world: GroundTruthWorld): AlignFit {
  const out96 = contrastPlane(outImg, 96);
  const out240 = contrastPlane(outImg, 240);
  const out560 = contrastPlane(outImg, 560);
  const src320 = contrastPlane(srcImg, 320);
  const src720 = contrastPlane(srcImg, 720);
  const src1400 = contrastPlane(srcImg, 1400);

  const spanTheta = world.cylBounds.maxTheta - world.cylBounds.minTheta;
  const spanX = world.planarBounds ? world.planarBounds.maxX - world.planarBounds.minX : null;
  const starts: AlignFit[] = [];
  const deg = Math.PI / 180;

  for (const s of [0.60, 0.72, 0.84, 0.94, 1.04, 1.15]) {
    const fNorm = 1 / Math.max(0.1, spanTheta * s);
    for (const shiftX of [-0.14, 0, 0.14]) {
      for (const rollDeg of [-2.5, 0, 2.5]) {
        starts.push({ proj: 'cylindrical', fNorm, cxNorm: 0.5 + shiftX, cyNorm: 0.5, pitch: 0, roll: rollDeg * deg, yaw: 0, alike: -1 });
      }
    }
  }
  if (spanX !== null) {
    for (const s of [0.64, 0.78, 0.90, 1.00, 1.12]) {
      const fNorm = 1 / Math.max(0.1, spanX * s);
      for (const shiftX of [-0.12, 0, 0.12]) {
        for (const rollDeg of [-2.5, 0, 2.5]) {
          starts.push({ proj: 'planar', fNorm, cxNorm: 0.5 + shiftX, cyNorm: 0.5, pitch: 0, roll: rollDeg * deg, yaw: 0, alike: -1 });
        }
      }
    }
  }

  let best: AlignFit | null = null;
  for (const proj of ['cylindrical', 'planar'] as const) {
    const sub = starts.filter((st) => st.proj === proj);
    if (sub.length === 0) continue;
    const scored = sub.map((st) => refineAlign(out96, src320, world, st, 0, false)).sort((a, b) => b.alike - a.alike).slice(0, 6);
    const ref96 = scored.map((st) => refineAlign(out96, src320, world, st, 18, false)).sort((a, b) => b.alike - a.alike).slice(0, 3);
    const ref240 = ref96.map((st) => refineAlign(out240, src720, world, st, 16, proj === 'planar')).sort((a, b) => b.alike - a.alike).slice(0, 2);
    const fineStarts = ref240.length === 2
      && (Math.abs(ref240[0]!.fNorm - ref240[1]!.fNorm) > 0.015 || Math.abs(ref240[0]!.cxNorm - ref240[1]!.cxNorm) > 0.01 || Math.abs(ref240[0]!.roll - ref240[1]!.roll) > 0.01)
      ? ref240
      : ref240.slice(0, 1);
    const ref560 = fineStarts.map((st) => refineAlign(out560, src1400, world, st, 14, proj === 'planar')).sort((a, b) => b.alike - a.alike);
    if (ref560[0] && (!best || ref560[0].alike > best.alike)) best = ref560[0];
  }
  return best!;
}

function percentile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  arr.sort((a, b) => a - b);
  return arr[Math.max(0, Math.min(arr.length - 1, Math.floor(arr.length * q)))]!;
}

/** Evaluates stitched panorama `outImg` against the starting photo in `world`. */
export function measurePanorama(
  outImg: RgbaImage,
  world: GroundTruthWorld,
  options: { readonly moverPhoto?: string; readonly makeSheet?: boolean } = {},
): MeasuredPanorama {
  const srcLoaded = loadHandImage(fileOf(world.sourcePhoto)).photo;
  const srcImg: RgbaImage = { width: srcLoaded.width, height: srcLoaded.height, data: new Uint8Array(srcLoaded.data.buffer, srcLoaded.data.byteOffset, srcLoaded.data.byteLength) };
  const w = outImg.width, h = outImg.height;

  // 1. Check empty / transparent pixels inside the cropped output.
  let emptyCount = 0;
  for (let i = 0; i < w * h; i += 1) if (outImg.data[i * 4 + 3]! < 250) emptyCount += 1;
  const emptyFrac = emptyCount / Math.max(1, w * h);

  // 2. Global alignment to ground-truth world cylinder in either cylindrical or planar projection.
  const fit = alignToGroundTruth(outImg, srcImg, world);
  const R = buildRotation(fit.yaw, fit.pitch, fit.roll);
  const fOut = fit.fNorm * w;

  // 3. Render ideal reference T in linear light at exact `(w x h)` + track world coords for moving objects.
  const srcLin = new Float32Array(srcImg.width * srcImg.height * 3);
  for (let i = 0, p = 0, o = 0; i < srcImg.width * srcImg.height; i += 1, p += 4, o += 3) {
    srcLin[o] = SRGB_TO_LIN[srcImg.data[p]!]!;
    srcLin[o + 1] = SRGB_TO_LIN[srcImg.data[p + 1]!]!;
    srcLin[o + 2] = SRGB_TO_LIN[srcImg.data[p + 2]!]!;
  }
  const refLin = new Float32Array(w * h * 3);
  const refValid = new Uint8Array(w * h);
  const usePlanarKept = fit.proj === 'planar' && world.possibleAreaPlanar !== null && world.planarBounds !== null;
  const mapA = new Float32Array(w * h);
  const mapB = new Float32Array(w * h);
  const thetaMap = world.moving ? new Float32Array(w * h) : null;
  const ySlopeMap = world.moving ? new Float32Array(w * h) : null;
  const rgb = new Float32Array(3);

  for (let y = 0; y < h; y += 1) {
    const ry = (y + 0.5 - fit.cyNorm * h) / fOut;
    for (let x = 0; x < w; x += 1) {
      const rx = (x + 0.5 - fit.cxNorm * w) / fOut;
      let ox: number, oy: number, oz: number;
      if (fit.proj === 'cylindrical') {
        if (Math.abs(rx) > Math.PI * 0.99) continue;
        ox = Math.sin(rx); oy = ry; oz = Math.cos(rx);
      } else {
        ox = rx; oy = ry; oz = 1;
      }
      const wx = R[0] * ox + R[1] * oy + R[2] * oz;
      const wy = R[3] * ox + R[4] * oy + R[5] * oz;
      const wz = R[6] * ox + R[7] * oy + R[8] * oz;
      const horiz = Math.hypot(wx, wz);
      if (horiz < 1e-6) continue;
      const theta = Math.atan2(wx, wz);
      const ySlope = wy / horiz;
      const idx = y * w + x;
      if (thetaMap && ySlopeMap) { thetaMap[idx] = theta; ySlopeMap[idx] = ySlope; }
      if (usePlanarKept) {
        if (wz > 0.25) { mapA[idx] = wx / wz; mapB[idx] = wy / wz; } else { mapA[idx] = NaN; }
      } else {
        mapA[idx] = theta;
        mapB[idx] = ySlope;
      }
      const u = world.srcWidth * 0.5 + (theta - world.midTheta) * world.worldFocal;
      const v = world.srcHeight * 0.5 + (ySlope - world.midY) * world.worldFocal;
      if (u >= 0 && v >= 0 && u < world.srcWidth - 1 && v < world.srcHeight - 1) {
        sampleLinearBilinear(srcLin, srcImg.width, srcImg.height, u, v, rgb);
        refLin[idx * 3] = rgb[0]!; refLin[idx * 3 + 1] = rgb[1]!; refLin[idx * 3 + 2] = rgb[2]!;
        refValid[idx] = 1;
      }
    }
  }

  // 4. Moving-object footprint mask & global linear RGB gain alignment (O vs T).
  const movExclude = new Uint8Array(w * h);
  if (world.moving && thetaMap && ySlopeMap) {
    const m = world.moving;
    for (let i = 0; i < w * h; i += 1) {
      if (!refValid[i]) continue;
      const t = thetaMap[i]!, ys = ySlopeMap[i]!;
      const rA = ((t - m.thetaA) / (m.halfTheta * 1.25)) ** 2 + ((ys - m.yA) / (m.halfY * 1.25)) ** 2;
      const rB = ((t - m.thetaB) / (m.halfTheta * 1.25)) ** 2 + ((ys - m.yB) / (m.halfY * 1.25)) ** 2;
      if (rA < 1 || rB < 1) movExclude[i] = 1;
    }
  }

  const ratios: [number[], number[], number[]] = [[], [], []];
  const gStride = Math.max(1, Math.floor((w * h) / 16000));
  for (let i = 0; i < w * h; i += gStride) {
    if (!refValid[i] || movExclude[i] || outImg.data[i * 4 + 3]! < 250) continue;
    for (let c = 0; c < 3; c += 1) {
      const oLin = SRGB_TO_LIN[outImg.data[i * 4 + c]!]!;
      const tLin = refLin[i * 3 + c]!;
      if (oLin > 0.02 && oLin < 0.88 && tLin > 0.02 && tLin < 0.88) ratios[c]!.push(oLin / tLin);
    }
  }
  const gGain = ratios.map((r) => (r.length >= 20 ? percentile(r, 0.5) : 1)) as [number, number, number];

  const refSrgb = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    if (!refValid[i]) continue;
    refSrgb[p] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(refLin[i * 3]! * gGain[0] * 4096)))]!;
    refSrgb[p + 1] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(refLin[i * 3 + 1]! * gGain[1] * 4096)))]!;
    refSrgb[p + 2] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(refLin[i * 3 + 2]! * gGain[2] * 4096)))]!;
    refSrgb[p + 3] = 255;
  }

  // 5. Evaluate moving-object doubling & slicing if applicable.
  let moverPresenceA: number | null = null;
  let moverPresenceB: number | null = null;
  let moverDoubled = false;
  let moverSliced = false;
  const keptMoverMask = new Uint8Array(w * h);

  if (world.moving && options.moverPhoto && thetaMap && ySlopeMap) {
    const loadedM = loadHandImage(fileOf(options.moverPhoto)).photo;
    const mw = loadedM.width, mh = loadedM.height;
    const mLin = new Float32Array(mw * mh * 3);
    for (let i = 0, p = 0, o = 0; i < mw * mh; i += 1, p += 4, o += 3) {
      mLin[o] = SRGB_TO_LIN[loadedM.data[p]!]!;
      mLin[o + 1] = SRGB_TO_LIN[loadedM.data[p + 1]!]!;
      mLin[o + 2] = SRGB_TO_LIN[loadedM.data[p + 2]!]!;
    }
    const evalBox = (cTheta: number, cY: number) => {
      const m = world.moving!;
      let sum = 0, count = 0;
      const qSum = [0, 0, 0, 0], qCnt = [0, 0, 0, 0];
      for (let i = 0; i < w * h; i += 1) {
        if (!refValid[i]) continue;
        const rx = (thetaMap[i]! - cTheta) / m.halfTheta;
        const ry = (ySlopeMap[i]! - cY) / m.halfY;
        if (rx * rx + ry * ry > 0.82) continue;
        sampleLinearBilinear(mLin, mw, mh, (0.5 + rx * 0.42) * (mw - 1), (0.5 + ry * 0.42) * (mh - 1), rgb);
        const mr = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[0]! * gGain[0] * 4096)))]!;
        const mg = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[1]! * gGain[1] * 4096)))]!;
        const mb = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[2]! * gGain[2] * 4096)))]!;
        const p = i * 4;
        const dMT = Math.hypot(mr - refSrgb[p]!, mg - refSrgb[p + 1]!, mb - refSrgb[p + 2]!);
        if (dMT < 22) continue;
        const dOT = Math.hypot(outImg.data[p]! - refSrgb[p]!, outImg.data[p + 1]! - refSrgb[p + 1]!, outImg.data[p + 2]! - refSrgb[p + 2]!);
        const dOM = Math.hypot(outImg.data[p]! - mr, outImg.data[p + 1]! - mg, outImg.data[p + 2]! - mb);
        const pres = Math.max(0, Math.min(1, 0.5 + 0.5 * ((dOT - dOM) / (dMT + 1))));
        sum += pres; count += 1;
        const q = (rx >= 0 ? 1 : 0) + (ry >= 0 ? 2 : 0);
        qSum[q] = qSum[q]! + pres; qCnt[q] = qCnt[q]! + 1;
      }
      const overall = count > 20 ? sum / count : 0;
      const quads = [0, 1, 2, 3].filter((q) => qCnt[q]! > 8).map((q) => qSum[q]! / qCnt[q]!);
      const sliced = quads.length >= 2 && Math.max(...quads) > 0.58 && Math.min(...quads) < 0.28 && (Math.max(...quads) - Math.min(...quads) > 0.38);
      return { overall, sliced };
    };
    const a = evalBox(world.moving.thetaA, world.moving.yA);
    const b = evalBox(world.moving.thetaB, world.moving.yB);
    moverPresenceA = a.overall;
    moverPresenceB = b.overall;
    moverDoubled = a.overall > 0.38 && b.overall > 0.38;
    moverSliced = a.sliced || b.sliced;
    // Mask out ONLY the single legitimately kept copy from static seam/double metrics.
    const keptCenter = a.overall >= b.overall
      ? { theta: world.moving.thetaA, y: world.moving.yA }
      : { theta: world.moving.thetaB, y: world.moving.yB };
    for (let i = 0; i < w * h; i += 1) {
      const rx = (thetaMap[i]! - keptCenter.theta) / (world.moving.halfTheta * 1.3);
      const ry = (ySlopeMap[i]! - keptCenter.y) / (world.moving.halfY * 1.3);
      if (rx * rx + ry * ry <= 1) keptMoverMask[i] = 1;
    }
  }

  // 6. Compute OKLab difference maps (O - T) for seamBand, seamJump, seamSharp.
  const dL = new Float32Array(w * h);
  const dA = new Float32Array(w * h);
  const dB = new Float32Array(w * h);
  const lumO = new Float32Array(w * h);
  const lumT = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    lumO[i] = 0.299 * outImg.data[p]! + 0.587 * outImg.data[p + 1]! + 0.114 * outImg.data[p + 2]!;
    lumT[i] = 0.299 * refSrgb[p]! + 0.587 * refSrgb[p + 1]! + 0.114 * refSrgb[p + 2]!;
    if (!refValid[i] || outImg.data[p + 3]! < 250) continue;
    const [oL, oa, ob] = srgbToOklab100(outImg.data[p]!, outImg.data[p + 1]!, outImg.data[p + 2]!);
    const [tL, ta, tb] = srgbToOklab100(refSrgb[p]!, refSrgb[p + 1]!, refSrgb[p + 2]!);
    dL[i] = oL - tL; dA[i] = oa - ta; dB[i] = ob - tb;
  }

  // Block-trimmed mean of OKLab diff (24x24 blocks) ignores subpixel edge shift and reveals vignetting/WB/exposure bands.
  const blk = Math.max(16, Math.round(Math.min(w, h) / 22));
  const bw = Math.floor(w / blk), bh = Math.floor(h / blk);
  const blkL = new Float32Array(bw * bh), blkA = new Float32Array(bw * bh), blkB = new Float32Array(bw * bh);
  const blkOk = new Uint8Array(bw * bh);
  const blkLs: number[] = [];
  const blkCs: number[] = [];

  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      const ls: number[] = [], as: number[] = [], bs: number[] = [];
      for (let y = by * blk; y < (by + 1) * blk; y += 2) {
        for (let x = bx * blk; x < (bx + 1) * blk; x += 2) {
          const i = y * w + x;
          if (!refValid[i] || keptMoverMask[i] || outImg.data[i * 4 + 3]! < 250) continue;
          ls.push(dL[i]!); as.push(dA[i]!); bs.push(dB[i]!);
        }
      }
      if (ls.length < 16) continue;
      ls.sort((u, v) => u - v); as.sort((u, v) => u - v); bs.sort((u, v) => u - v);
      const lo = Math.floor(ls.length * 0.25), hi = Math.max(lo + 1, Math.ceil(ls.length * 0.75));
      let ml = 0, ma = 0, mb = 0;
      for (let k = lo; k < hi; k += 1) { ml += ls[k]!; ma += as[k]!; mb += bs[k]!; }
      const inv = 1 / (hi - lo);
      ml *= inv; ma *= inv; mb *= inv;
      const bi = by * bw + bx;
      blkL[bi] = ml; blkA[bi] = ma; blkB[bi] = mb; blkOk[bi] = 1;
      blkLs.push(ml);
      blkCs.push(Math.hypot(ma, mb));
    }
  }
  // Peak-to-peak low-frequency luminance/chroma unevenness across the panorama (vignetting valleys, WB/exposure drift).
  const lumSpan = blkLs.length >= 6 ? percentile([...blkLs], 0.98) - percentile([...blkLs], 0.02) : 0;
  const chrSpan = blkCs.length >= 6 ? percentile([...blkCs], 0.98) * 1.4 : 0;
  const seamBand = Math.max(lumSpan, chrSpan);

  const jumps: number[] = [];
  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      const bi = by * bw + bx;
      if (!blkOk[bi]) continue;
      for (const [dx, dy] of [[2, 0], [0, 2]] as const) {
        if (bx + dx < bw && by + dy < bh && blkOk[(by + dy) * bw + (bx + dx)]) {
          const bj = (by + dy) * bw + (bx + dx);
          jumps.push(Math.hypot(blkL[bi]! - blkL[bj]!, blkA[bi]! - blkA[bj]!, blkB[bi]! - blkB[bj]!));
        }
      }
    }
  }
  const seamJump = percentile(jumps, 0.98);

  // Sharp seam detector on smooth regions of T (6-px dipole across x and y on 1-px denoised diff).
  const dLs = blurBox(dL, w, h, 1), dAs = blurBox(dA, w, h, 1), dBs = blurBox(dB, w, h, 1);
  const sharpSteps: number[] = [];
  const stepS = Math.max(2, Math.floor(Math.max(w, h) / 280));
  for (let y = 8; y < h - 8; y += stepS) {
    for (let x = 8; x < w - 8; x += stepS) {
      const i = y * w + x;
      if (!refValid[i] || keptMoverMask[i]) continue;
      // Ensure local region of T is genuinely smooth (no real scene edge within 7 px).
      let tMin = 255, tMax = 0;
      for (let dy = -6; dy <= 6; dy += 2) {
        for (let dx = -6; dx <= 6; dx += 2) {
          const v = lumT[(y + dy) * w + (x + dx)]!;
          if (v < tMin) tMin = v;
          if (v > tMax) tMax = v;
        }
      }
      if (tMax - tMin > 12) continue;
      let lL = 0, rL = 0, lA = 0, rA = 0, lB = 0, rB = 0;
      let uL = 0, dnL = 0, uA = 0, dnA = 0, uB = 0, dnB = 0;
      for (let k = 1; k <= 6; k += 1) {
        lL += dLs[i - k]!; rL += dLs[i + k]!; lA += dAs[i - k]!; rA += dAs[i + k]!; lB += dBs[i - k]!; rB += dBs[i + k]!;
        uL += dLs[i - k * w]!; dnL += dLs[i + k * w]!; uA += dAs[i - k * w]!; dnA += dAs[i + k * w]!; uB += dBs[i - k * w]!; dnB += dBs[i + k * w]!;
      }
      const hStep = Math.hypot(lL - rL, lA - rA, lB - rB) / 6;
      const vStep = Math.hypot(uL - dnL, uA - dnA, uB - dnB) / 6;
      sharpSteps.push(Math.max(hStep, vStep));
    }
  }
  const seamSharp = sharpSteps.length >= 25 ? percentile(sharpSteps, 0.99) : 0;

  // 7. Dense local patch displacement field -> doubled edges, straight-line bend, tearing.
  // Light 1-px smoothing suppresses 2-px woven-fabric Nyquist aliasing and sensor grain without hiding >= 2 px tears.
  const lumOs = blurBox(lumO, w, h, 1);
  const lumTs = blurBox(lumT, w, h, 1);
  const patchHalf = 14;
  const gridStep = Math.max(14, Math.round(Math.min(w, h) / 26));
  const gxN = Math.max(1, Math.floor((w - 2 * (patchHalf + 12)) / gridStep));
  const gyN = Math.max(1, Math.floor((h - 2 * (patchHalf + 12)) / gridStep));
  const gx0 = Math.floor((w - (gxN - 1) * gridStep) * 0.5);
  const gy0 = Math.floor((h - (gyN - 1) * gridStep) * 0.5);

  const flowX = new Float32Array(gxN * gyN);
  const flowY = new Float32Array(gxN * gyN);
  const flowNcc = new Float32Array(gxN * gyN).fill(-2);
  const ghostScores: number[] = [];
  let texturedPatches = 0;
  let badPatches = 0;

  // Precompute Sobel gradient magnitudes for double-edge detection.
  const gradO = new Float32Array(w * h);
  const gradT = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = row + x;
      gradO[i] = Math.hypot(lumOs[i + 1]! - lumOs[i - 1]!, lumOs[i + w]! - lumOs[i - w]!);
      gradT[i] = Math.hypot(lumTs[i + 1]! - lumTs[i - 1]!, lumTs[i + w]! - lumTs[i - w]!);
    }
  }

  const patchO = new Float32Array((patchHalf + 1) * (patchHalf + 1));
  let curPatchMeanO = 0;
  let curPatchVarO = 0;
  let curPatchCnt = 0;

  const preparePatchO = (cx: number, cy: number): boolean => {
    let sO = 0, cnt = 0;
    for (let py = -patchHalf; py <= patchHalf; py += 2) {
      const rO = (cy + py) * w;
      for (let px = -patchHalf; px <= patchHalf; px += 2) {
        const v = lumOs[rO + cx + px]!;
        patchO[cnt] = v;
        sO += v;
        cnt += 1;
      }
    }
    const mO = sO / cnt;
    let aa = 0;
    for (let k = 0; k < cnt; k += 1) {
      const a = patchO[k]! - mO;
      patchO[k] = a;
      aa += a * a;
    }
    curPatchMeanO = mO;
    curPatchVarO = aa;
    curPatchCnt = cnt;
    return aa >= 16;
  };

  const patchNcc = (cx: number, cy: number, dx: number, dy: number): number => {
    const base = curPatchMeanO;
    let sT = 0, sTT = 0, ab = 0, k = 0;
    for (let py = -patchHalf; py <= patchHalf; py += 2) {
      const rT = (cy + py + dy) * w;
      for (let px = -patchHalf; px <= patchHalf; px += 2) {
        const t = lumTs[rT + cx + px + dx]! - base;
        sT += t;
        sTT += t * t;
        ab += patchO[k]! * t;
        k += 1;
      }
    }
    const bb = sTT - (sT * sT) / curPatchCnt;
    return bb < 16 ? -1 : ab / Math.sqrt(curPatchVarO * bb + 1e-6);
  };

  for (let gy = 0; gy < gyN; gy += 1) {
    const cy = gy0 + gy * gridStep;
    for (let gx = 0; gx < gxN; gx += 1) {
      const cx = gx0 + gx * gridStep;
      const centerIdx = cy * w + cx;
      if (!refValid[centerIdx] || keptMoverMask[centerIdx]) continue;
      // Skip any patch whose 29x29 footprint clips the legitimately kept moving object.
      let touchesMover = false;
      for (let py = -patchHalf; py <= patchHalf && !touchesMover; py += 7) {
        const r = (cy + py) * w;
        for (let px = -patchHalf; px <= patchHalf; px += 7) {
          if (keptMoverMask[r + cx + px]) { touchesMover = true; break; }
        }
      }
      if (touchesMover) continue;
      // Skip flat patches with no texture to align.
      let mT = 0, mT2 = 0, cnt = 0, edgeSumT = 0;
      for (let py = -patchHalf; py <= patchHalf; py += 2) {
        const r = (cy + py) * w;
        for (let px = -patchHalf; px <= patchHalf; px += 2) {
          const v = lumT[r + cx + px]!;
          mT += v; mT2 += v * v; edgeSumT += gradT[r + cx + px]!; cnt += 1;
        }
      }
      const stdT = Math.sqrt(Math.max(0, mT2 / cnt - (mT / cnt) ** 2));
      if (stdT < 7) continue;
      texturedPatches += 1;
      if (!preparePatchO(cx, cy)) { badPatches += 1; continue; }

      // Coarse search [-10..10] step 2, then fine [-2..2] step 1 around best.
      // Tiny quadratic proximity tie-breaker suppresses 1D aperture-problem sliding along straight edges
      // without hiding genuine >= 2 px seam tears or geometric bends.
      let bestDx = 0, bestDy = 0, bestScore = -2, bestNcc = -2;
      for (let dy = -10; dy <= 10; dy += 2) {
        for (let dx = -10; dx <= 10; dx += 2) {
          const c = patchNcc(cx, cy, dx, dy);
          const sc = c - 0.0012 * (dx * dx + dy * dy);
          if (sc > bestScore) { bestScore = sc; bestNcc = c; bestDx = dx; bestDy = dy; }
        }
      }
      const cDx = bestDx, cDy = bestDy;
      for (let dy = Math.max(-10, cDy - 2); dy <= Math.min(10, cDy + 2); dy += 1) {
        for (let dx = Math.max(-10, cDx - 2); dx <= Math.min(10, cDx + 2); dx += 1) {
          const c = patchNcc(cx, cy, dx, dy);
          const sc = c - 0.0012 * (dx * dx + dy * dy);
          if (sc > bestScore) { bestScore = sc; bestNcc = c; bestDx = dx; bestDy = dy; }
        }
      }
      // Parabolic sub-pixel refinement.
      let subDx = bestDx, subDy = bestDy;
      if (Math.abs(bestDx) < 10) {
        const l = patchNcc(cx, cy, bestDx - 1, bestDy), r = patchNcc(cx, cy, bestDx + 1, bestDy);
        const den = l - 2 * bestNcc + r;
        if (Math.abs(den) > 1e-6 && den < 0) subDx += Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den));
      }
      if (Math.abs(bestDy) < 10) {
        const u = patchNcc(cx, cy, bestDx, bestDy - 1), d = patchNcc(cx, cy, bestDx, bestDy + 1);
        const den = u - 2 * bestNcc + d;
        if (Math.abs(den) > 1e-6 && den < 0) subDy += Math.max(-0.5, Math.min(0.5, 0.5 * (u - d) / den));
      }

      // Check 2D gradient isotropy so tear/bend flow only trusts patches constrained in both x and y.
      let gxx = 0, gyy = 0, gxy = 0;
      for (let py = -patchHalf; py <= patchHalf; py += 2) {
        const r = (cy + py) * w;
        for (let px = -patchHalf; px <= patchHalf; px += 2) {
          const idx = r + cx + px;
          const gxV = lumT[idx + 1]! - lumT[idx - 1]!;
          const gyV = lumT[idx + w]! - lumT[idx - w]!;
          gxx += gxV * gxV; gyy += gyV * gyV; gxy += gxV * gyV;
        }
      }
      const tr = gxx + gyy;
      const det = gxx * gyy - gxy * gxy;
      const is2D = tr > 1 && (4 * det) / (tr * tr) > 0.12;

      const gi = gy * gxN + gx;
      flowX[gi] = subDx;
      flowY[gi] = subDy;
      flowNcc[gi] = is2D ? bestNcc : -1;
      if (bestNcc < 0.60) badPatches += 1;

      // Double-edge / ghost check on patches with clear real edges:
      // compares gradient-magnitude structure of O vs shifted T, plus unmatched edge energy in O.
      if (edgeSumT / cnt > 10) {
        let gAb = 0, gAa = 0, gBb = 0, excess = 0, totT = 0;
        for (let py = -patchHalf; py <= patchHalf; py += 2) {
          const rO = (cy + py) * w;
          const rT = (cy + py + bestDy) * w;
          for (let px = -patchHalf; px <= patchHalf; px += 2) {
            const go = gradO[rO + cx + px]!;
            const gt = gradT[rT + cx + px + bestDx]!;
            // Local 3x3 max of gradT absorbs 1px subpixel phase shift without masking 3..12px doubled edges.
            const ti = rT + cx + px + bestDx;
            const maxGt = Math.max(gt, gradT[ti - 1]!, gradT[ti + 1]!, gradT[ti - w]!, gradT[ti + w]!);
            if (go > 1.45 * maxGt + 8) excess += go - (1.45 * maxGt + 8);
            totT += gt;
            gAb += go * gt; gAa += go * go; gBb += gt * gt;
          }
        }
        const gradCos = gAb / Math.sqrt(gAa * gBb + 1e-6);
        const excessRatio = excess / (totT + 200);
        ghostScores.push(Math.max(0, 1 - gradCos) * 0.7 + excessRatio * 0.6);
      }
    }
  }

  const doubled = percentile(ghostScores, 0.98);
  const badFrac = texturedPatches > 0 ? badPatches / texturedPatches : 0;

  // Adjacent patch flow jumps -> tearing across a seam (require >= 4 jumping pairs so a single isolated noisy edge never fakes a tear).
  const tearJumps: number[] = [];
  for (let gy = 0; gy < gyN; gy += 1) {
    for (let gx = 0; gx < gxN; gx += 1) {
      const i = gy * gxN + gx;
      if (flowNcc[i]! < 0.70) continue;
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        if (gx + dx < gxN && gy + dy < gyN) {
          const j = (gy + dy) * gxN + (gx + dx);
          if (flowNcc[j]! >= 0.70) {
            tearJumps.push(Math.hypot(flowX[i]! - flowX[j]!, flowY[i]! - flowY[j]!));
          }
        }
      }
    }
  }
  tearJumps.sort((a, b) => a - b);
  const tearIdx = tearJumps.length >= 6 ? Math.min(tearJumps.length - 4, Math.floor(tearJumps.length * 0.97)) : 0;
  const tearPx = tearJumps.length >= 6 ? tearJumps[tearIdx]! : 0;

  // Straight-line bend (% of panorama extent): max residual from linear fit of dy(x) along rows and dx(y) along cols.
  const lineBows: number[] = [];
  const fitLineBow = (pts: readonly (readonly [number, number])[], spanPx: number) => {
    if (pts.length < 4) return;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const n = pts.length;
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-6) return;
    const b = (n * sxy - sx * sy) / den;
    const a = (sy - b * sx) / n;
    const res = pts.map(([x, y]) => (Math.abs(y - (a + b * x)) / spanPx) * 100);
    lineBows.push(percentile(res, 0.90));
  };
  for (let gy = 0; gy < gyN; gy += 1) {
    const pts: [number, number][] = [];
    for (let gx = 0; gx < gxN; gx += 1) {
      const i = gy * gxN + gx;
      if (flowNcc[i]! >= 0.72) pts.push([gx0 + gx * gridStep, flowY[i]!]);
    }
    fitLineBow(pts, w);
  }
  for (let gx = 0; gx < gxN; gx += 1) {
    const pts: [number, number][] = [];
    for (let gy = 0; gy < gyN; gy += 1) {
      const i = gy * gxN + gx;
      if (flowNcc[i]! >= 0.72) pts.push([gy0 + gy * gridStep, flowX[i]!]);
    }
    fitLineBow(pts, h);
  }
  const bendPct = lineBows.length > 0 ? percentile(lineBows, 0.90) : 0;

  // Kept share of the largest possible inscribed rectangle: measure actual ground-truth mapped area over opaque
  // pixels where `refValid === 1` inside the true camera union (requiring color agreement when global alignment failed),
  // clamped strictly to [0, 1] so unleveled tilts or collapsed fits never exceed 100%.
  const possibleArea = usePlanarKept ? world.possibleAreaPlanar! : world.possibleAreaCyl;
  const kBounds = usePlanarKept
    ? { minA: world.planarBounds!.minX, maxA: world.planarBounds!.maxX, minB: world.planarBounds!.minY, maxB: world.planarBounds!.maxY }
    : { minA: world.cylBounds.minTheta, maxA: world.cylBounds.maxTheta, minB: world.cylBounds.minY, maxB: world.cylBounds.maxY };
  const spanA = Math.max(1e-6, kBounds.maxA - kBounds.minA);
  const spanB = Math.max(1e-6, kBounds.maxB - kBounds.minB);
  const longG = 240;
  const kw = spanA >= spanB ? longG : Math.max(24, Math.round(longG * (spanA / spanB)));
  const kh = spanB > spanA ? longG : Math.max(24, Math.round(longG * (spanB / spanA)));
  const stepA = spanA / kw;
  const stepB = spanB / kh;
  const camMask = new Uint8Array(kw * kh);
  for (let gy = 0; gy < kh; gy += 1) {
    const bVal = kBounds.minB + (gy + 0.5) * stepB;
    const row = gy * kw;
    for (let gx = 0; gx < kw; gx += 1) {
      const aVal = kBounds.minA + (gx + 0.5) * stepA;
      const wx = usePlanarKept ? aVal : Math.sin(aVal);
      const wy = bVal;
      const wz = usePlanarKept ? 1 : Math.cos(aVal);
      for (const cam of world.cameras) {
        const Rt = cam.Rt;
        const qz = Rt[6] * wx + Rt[7] * wy + Rt[8] * wz;
        if (qz <= 0.05) continue;
        const u = ((Rt[0] * wx + Rt[1] * wy + Rt[2] * wz) / qz) * cam.focalPx + cam.width * 0.5;
        const v = ((Rt[3] * wx + Rt[4] * wy + Rt[5] * wz) / qz) * cam.focalPx + cam.height * 0.5;
        if (u >= 1 && v >= 1 && u <= cam.width - 2 && v <= cam.height - 2) {
          camMask[row + gx] = 1;
          break;
        }
      }
    }
  }
  const hitMask = new Uint8Array(kw * kh);
  const trustGlobalAlign = fit.alike >= 0.55;
  for (let i = 0; i < w * h; i += 1) {
    if (!refValid[i] || outImg.data[i * 4 + 3]! < 250) continue;
    const aVal = mapA[i]!;
    if (!Number.isFinite(aVal)) continue;
    const bVal = mapB[i]!;
    const gx = Math.floor((aVal - kBounds.minA) / stepA);
    const gy = Math.floor((bVal - kBounds.minB) / stepB);
    if (gx < 0 || gy < 0 || gx >= kw || gy >= kh) continue;
    const cell = gy * kw + gx;
    if (!camMask[cell]) continue;
    if (trustGlobalAlign || Math.hypot(dL[i]!, dA[i]!, dB[i]!) < 22) hitMask[cell] = 1;
  }
  let hitCells = 0;
  for (let i = 0; i < hitMask.length; i += 1) if (hitMask[i]) hitCells += 1;
  const kept = Math.max(0, Math.min(1, (hitCells * stepA * stepB) / Math.max(1e-6, possibleArea)));
  const tiltDeg = Math.abs((fit.roll * 180) / Math.PI);

  // Optional 3-row visual inspection sheet: top = ideal reference T, middle = actual result O, bottom = 4x amplified Lab diff.
  let sheet: RgbaImage | undefined;
  if (options.makeSheet) {
    const gap = 6;
    const sh = h * 3 + gap * 2;
    const data = new Uint8Array(w * sh * 4);
    data.fill(24);
    for (let y = 0; y < h; y += 1) {
      data.set(refSrgb.subarray(y * w * 4, (y + 1) * w * 4), y * w * 4);
      data.set(outImg.data.subarray(y * w * 4, (y + 1) * w * 4), (y + h + gap) * w * 4);
      const dRow = (y + 2 * (h + gap)) * w * 4;
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const mag = Math.min(255, Math.round(Math.hypot(dL[i]!, dA[i]!, dB[i]!) * 8));
        const p = dRow + x * 4;
        data[p] = mag;
        data[p + 1] = Math.max(0, Math.min(255, Math.round(128 + dL[i]! * 6)));
        data[p + 2] = Math.max(0, Math.min(255, Math.round(128 + (dA[i]! - dB[i]!) * 4)));
        data[p + 3] = 255;
      }
    }
    sheet = { width: w, height: sh, data };
  }

  return {
    metrics: {
      projection: fit.proj,
      alike: fit.alike,
      seamBand,
      seamJump,
      seamSharp,
      doubled,
      bendPct,
      tiltDeg,
      tearPx,
      badFrac,
      emptyFrac,
      kept,
      moverPresenceA,
      moverPresenceB,
      moverDoubled,
      moverSliced,
    },
    sheet,
  };
}
