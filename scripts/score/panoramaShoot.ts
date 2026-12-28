/**
 * Virtual turned-camera synthesizer for `scripts/score/panorama.ts`.
 * Projects a sharp film photo onto a cylindrical world, photographs it with 2..6 pinhole cameras (exact 3D rotations,
 * 24..50 mm focal lengths, exposure, CIE D-illuminant white balance, radial vignetting, sensor noise, optional EXIF
 * FocalLengthIn35mmFilm, optional moving objects in the overlap, optional unrelated photo), and computes exact
 * ground-truth union coverage and largest inscribed full rectangle in both cylindrical and planar projections.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { rodrigues, type Mat3 } from '@/lib/panorama/panoramaGeometry';
import { loadHandImage } from '../hand/io';
import { jpegWasmMode, loadJpegWasmEncoder } from '../marketplaceBatch/jpegWasmEncoder';
import type { PanoramaCase } from './panoramaCases';
import { fileOf } from './runInApp';

const CACHE_VERSION = 'pano-shoot-v1';

export const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i += 1) SRGB_TO_LIN[i] = srgbToLinear(i / 255);
export const LIN_LUT = new Uint8Array(4097);
for (let i = 0; i <= 4096; i += 1) LIN_LUT[i] = Math.max(0, Math.min(255, Math.round(linearToSrgb(i / 4096) * 255)));

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GAUSS_LUT_SIZE = 65536;
const GAUSS_LUT = new Float32Array(GAUSS_LUT_SIZE);
{
  const gRng = mulberry32(0x9e3779b9);
  for (let i = 0; i < GAUSS_LUT_SIZE; i += 2) {
    const u1 = Math.max(1e-7, gRng());
    const u2 = gRng();
    const r = Math.sqrt(-2 * Math.log(u1));
    GAUSS_LUT[i] = r * Math.cos(2 * Math.PI * u2);
    GAUSS_LUT[i + 1] = r * Math.sin(2 * Math.PI * u2);
  }
}

/** Fast linear bilinear interpolation (zero heap allocations; shared with `panoramaMeasure.ts`). */
export function sampleLinearBilinear(lin: Float32Array, w: number, h: number, u: number, v: number, out: Float32Array): void {
  const cx = u < 0 ? 0 : u > w - 1.001 ? w - 1.001 : u;
  const cy = v < 0 ? 0 : v > h - 1.001 ? h - 1.001 : v;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * w + x0) * 3;
  const i10 = i00 + 3;
  const i01 = i00 + w * 3;
  const i11 = i01 + 3;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  out[0] = lin[i00]! * w00 + lin[i10]! * w10 + lin[i01]! * w01 + lin[i11]! * w11;
  out[1] = lin[i00 + 1]! * w00 + lin[i10 + 1]! * w10 + lin[i01 + 1]! * w01 + lin[i11 + 1]! * w11;
  out[2] = lin[i00 + 2]! * w00 + lin[i10 + 2]! * w10 + lin[i01 + 2]! * w01 + lin[i11 + 2]! * w11;
}

export function mat3Mul(A: Mat3, B: Mat3): Mat3 {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

function mat3T(A: Mat3): Mat3 {
  return [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
}

/** CIE D-illuminant white point in linear sRGB (normalized so G = 1), for physically realistic WB shifts. */
function daylightLinearRgb(kelvin: number): readonly [number, number, number] {
  const T = Math.max(4000, Math.min(25000, kelvin));
  const invT = 1000 / T;
  const x = T <= 7000
    ? -4.6070 * invT ** 3 + 2.9678 * invT ** 2 + 0.09911 * invT + 0.244063
    : -2.0064 * invT ** 3 + 1.9018 * invT ** 2 + 0.24748 * invT + 0.237040;
  const y = -3.000 * x * x + 2.870 * x - 0.275;
  const X = x / y;
  const Y = 1;
  const Z = (1 - x - y) / y;
  // XYZ -> linear sRGB
  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const b = 0.0557 * X - 0.2040 * Y + 1.0570 * Z;
  return [r / g, 1, b / g];
}

function wbMultipliers(deltaK: number): readonly [number, number, number] {
  const ref = daylightLinearRgb(5500);
  const cur = daylightLinearRgb(5500 + deltaK);
  return [cur[0] / ref[0], 1, cur[2] / ref[2]];
}

/** Splices a minimal valid APP1 EXIF header carrying `FocalLengthIn35mmFilm` right after JPEG SOI. */
function spliceExifFocal35mm(jpegBytes: Uint8Array, focal35mm: number): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return jpegBytes;
  // TIFF (LE): 8B header + IFD0 (2 + 12 + 4 = 18B) + ExifIFD (2 + 12 + 4 = 18B) = 44B
  const tiff = new Uint8Array(44);
  const dv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; // II (LE)
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true); // IFD0 offset = 8
  // IFD0 at 8
  dv.setUint16(8, 1, true); // 1 entry
  dv.setUint16(10, 0x8769, true); // ExifIFD pointer
  dv.setUint16(12, 4, true); // LONG
  dv.setUint32(14, 1, true);
  dv.setUint32(18, 26, true); // ExifIFD offset = 26
  dv.setUint32(22, 0, true); // next IFD = 0
  // ExifIFD at 26
  dv.setUint16(26, 1, true); // 1 entry
  dv.setUint16(28, 0xa405, true); // FocalLengthIn35mmFilm
  dv.setUint16(30, 3, true); // SHORT
  dv.setUint32(32, 1, true);
  dv.setUint16(36, Math.round(focal35mm), true);
  dv.setUint32(40, 0, true);

  // APP1 segment: FF E1 <len(2)> "Exif\0\0"(6) + tiff(44) -> len = 2 + 6 + 44 = 52
  const app1 = new Uint8Array(2 + 52);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1[2] = 0; app1[3] = 52;
  app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
  app1.set(tiff, 10);

  const out = new Uint8Array(jpegBytes.length + app1.length);
  out.set(jpegBytes.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpegBytes.subarray(2), 2 + app1.length);
  return out;
}

function encodeJpegFast(rgba: Uint8Array, width: number, height: number, quality: number): Uint8Array {
  const wasm = loadJpegWasmEncoder();
  if (wasm) {
    const encoded = wasm.encodeRgba8(rgba, width, height, jpegWasmMode(quality));
    if (encoded) return encoded;
  }
  return new Uint8Array(jpeg.encode({ width, height, data: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength) }, quality).data);
}

/** Catmull-Rom cubic interpolation of a linear RGB float buffer `(w x h x 3)`, zero allocations per pixel. */
function sampleLinearBicubic(lin: Float32Array, w: number, h: number, u: number, v: number, out: Float32Array): void {
  const cx = u < 0 ? 0 : u > w - 1 ? w - 1 : u;
  const cy = v < 0 ? 0 : v > h - 1 ? h - 1 : v;
  const ix = Math.floor(cx);
  const iy = Math.floor(cy);
  const fx = cx - ix;
  const fy = cy - iy;
  const fx2 = fx * fx, fx3 = fx2 * fx;
  const fy2 = fy * fy, fy3 = fy2 * fy;
  const wx0 = -0.5 * fx + fx2 - 0.5 * fx3;
  const wx1 = 1 - 2.5 * fx2 + 1.5 * fx3;
  const wx2 = 0.5 * fx + 2 * fx2 - 1.5 * fx3;
  const wx3 = -0.5 * fx2 + 0.5 * fx3;
  const wy0 = -0.5 * fy + fy2 - 0.5 * fy3;
  const wy1 = 1 - 2.5 * fy2 + 1.5 * fy3;
  const wy2 = 0.5 * fy + 2 * fy2 - 1.5 * fy3;
  const wy3 = -0.5 * fy2 + 0.5 * fy3;
  const wm1 = w - 1, hm1 = h - 1;
  const x0 = ix > 0 ? ix - 1 : 0;
  const x1 = ix;
  const x2 = ix + 1 < w ? ix + 1 : wm1;
  const x3 = ix + 2 < w ? ix + 2 : wm1;
  const y0 = iy > 0 ? iy - 1 : 0;
  const y1 = iy;
  const y2 = iy + 1 < h ? iy + 1 : hm1;
  const y3 = iy + 2 < h ? iy + 2 : hm1;
  let r = 0, g = 0, b = 0;
  for (let j = 0; j < 4; j += 1) {
    const row = (j === 0 ? y0 : j === 1 ? y1 : j === 2 ? y2 : y3) * w;
    const wy = j === 0 ? wy0 : j === 1 ? wy1 : j === 2 ? wy2 : wy3;
    const i0 = (row + x0) * 3;
    const i1 = (row + x1) * 3;
    const i2 = (row + x2) * 3;
    const i3 = (row + x3) * 3;
    r += (lin[i0]! * wx0 + lin[i1]! * wx1 + lin[i2]! * wx2 + lin[i3]! * wx3) * wy;
    g += (lin[i0 + 1]! * wx0 + lin[i1 + 1]! * wx1 + lin[i2 + 1]! * wx2 + lin[i3 + 1]! * wx3) * wy;
    b += (lin[i0 + 2]! * wx0 + lin[i1 + 2]! * wx1 + lin[i2 + 2]! * wx2 + lin[i3 + 2]! * wx3) * wy;
  }
  out[0] = r > 0 ? r : 0;
  out[1] = g > 0 ? g : 0;
  out[2] = b > 0 ? b : 0;
}

export interface VirtualCamera {
  readonly viewIndex: number;
  readonly row: number;
  readonly col: number;
  readonly width: number;
  readonly height: number;
  readonly focalPx: number;
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly rollDeg: number;
  readonly R: Mat3;
  readonly Rt: Mat3;
  readonly ev: number;
  readonly wbDeltaK: number;
  readonly vignette: number;
}

export interface MovingPlacement {
  readonly camA: number;
  readonly camB: number;
  /** World cylinder coordinates `(theta, ySlope)` of the object center in camA and camB, plus half-extents. */
  readonly thetaA: number;
  readonly yA: number;
  readonly thetaB: number;
  readonly yB: number;
  readonly halfTheta: number;
  readonly halfY: number;
}

export interface ShotFileSpec {
  readonly name: string;
  readonly path: string;
  readonly isStranger: boolean;
}

export interface GroundTruthWorld {
  readonly caseId: string;
  readonly sourcePhoto: string;
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly worldFocal: number;
  readonly midTheta: number;
  readonly midY: number;
  readonly cameras: readonly VirtualCamera[];
  readonly moving: MovingPlacement | null;
  readonly strangerName: string | null;
  /** Exact largest-inscribed-rectangle area in normalized projection units `(width/F)*(height/F)`. */
  readonly possibleAreaCyl: number;
  readonly possibleAreaPlanar: number | null;
  /** Expected uncropped cylindrical and planar angular spans, for initializing alignment. */
  readonly cylBounds: { readonly minTheta: number; readonly maxTheta: number; readonly minY: number; readonly maxY: number };
  readonly planarBounds: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number } | null;
  readonly files: readonly ShotFileSpec[];
}

function viewDimensions(one: PanoramaCase): { readonly w: number; readonly h: number } {
  if (one.id === 'bench-6x24mp') {
    return one.orientation === 'landscape' ? { w: 6000, h: 4000 } : { w: 4000, h: 6000 };
  }
  const views = one.rows * one.cols;
  if (one.large) {
    // 24+ MP input/stitched scenes: 6000x4000 for 2-view, scaled so 3..6 views produce >= 24 MP panoramas cleanly.
    const long = views <= 2 ? 6000 : views <= 3 ? 4800 : views === 4 ? 4200 : 3800;
    const short = Math.round((long * 2) / 3);
    return one.orientation === 'landscape' ? { w: long, h: short } : { w: short, h: long };
  }
  const long = 1440;
  const short = 960;
  return one.orientation === 'landscape' ? { w: long, h: short } : { w: short, h: long };
}

function largestInscribedRectArea(mask: Uint8Array, w: number, h: number): number {
  const heights = new Int32Array(w);
  const stack = new Int32Array(w + 1);
  let best = 0;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) heights[x] = mask[row + x] ? heights[x]! + 1 : 0;
    let top = 0;
    for (let x = 0; x <= w; x += 1) {
      const curH = x < w ? heights[x]! : 0;
      while (top > 0 && heights[stack[top - 1]!]! > curH) {
        const hh = heights[stack[--top]!]!;
        const left = top > 0 ? stack[top - 1]! + 1 : 0;
        const area = (x - left) * hh;
        if (area > best) best = area;
      }
      stack[top++] = x;
    }
  }
  return best;
}

/** Exact largest inscribed full-rectangle area in normalized coordinates for the union of `cameras`. */
function computePossibleInscribedArea(
  cameras: readonly VirtualCamera[],
  proj: 'cylindrical' | 'planar',
): { readonly area: number; readonly bounds: { minA: number; maxA: number; minB: number; maxB: number } } | null {
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  const samples = 24;
  for (const cam of cameras) {
    const R = cam.R;
    for (let s = 0; s <= samples; s += 1) {
      const t = s / samples;
      for (const [u, v] of [[t * (cam.width - 1), 0], [t * (cam.width - 1), cam.height - 1], [0, t * (cam.height - 1)], [cam.width - 1, t * (cam.height - 1)]] as const) {
        const dx = (u + 0.5 - cam.width * 0.5) / cam.focalPx;
        const dy = (v + 0.5 - cam.height * 0.5) / cam.focalPx;
        const wx = R[0] * dx + R[1] * dy + R[2];
        const wy = R[3] * dx + R[4] * dy + R[5];
        const wz = R[6] * dx + R[7] * dy + R[8];
        if (proj === 'planar') {
          if (wz <= 0.25) return null;
          const a = wx / wz, b = wy / wz;
          if (a < minA) minA = a; if (a > maxA) maxA = a;
          if (b < minB) minB = b; if (b > maxB) maxB = b;
        } else {
          const horiz = Math.hypot(wx, wz);
          const a = Math.atan2(wx, wz), b = wy / Math.max(1e-6, horiz);
          if (a < minA) minA = a; if (a > maxA) maxA = a;
          if (b < minB) minB = b; if (b > maxB) maxB = b;
        }
      }
    }
  }
  const spanA = maxA - minA;
  const spanB = maxB - minB;
  if (!(spanA > 1e-4 && spanB > 1e-4) || (proj === 'planar' && spanA > 6)) return null;
  const longG = 320;
  const gw = spanA >= spanB ? longG : Math.max(24, Math.round(longG * (spanA / spanB)));
  const gh = spanB > spanA ? longG : Math.max(24, Math.round(longG * (spanB / spanA)));
  const mask = new Uint8Array(gw * gh);
  const stepA = spanA / gw;
  const stepB = spanB / gh;
  for (let y = 0; y < gh; y += 1) {
    const b = minB + (y + 0.5) * stepB;
    const row = y * gw;
    for (let x = 0; x < gw; x += 1) {
      const a = minA + (x + 0.5) * stepA;
      const wx = proj === 'cylindrical' ? Math.sin(a) : a;
      const wy = b;
      const wz = proj === 'cylindrical' ? Math.cos(a) : 1;
      for (const cam of cameras) {
        const Rt = cam.Rt;
        const qz = Rt[6] * wx + Rt[7] * wy + Rt[8] * wz;
        if (qz <= 0.05) continue;
        const u = ((Rt[0] * wx + Rt[1] * wy + Rt[2] * wz) / qz) * cam.focalPx + cam.width * 0.5;
        const v = ((Rt[3] * wx + Rt[4] * wy + Rt[5] * wz) / qz) * cam.focalPx + cam.height * 0.5;
        if (u >= 1 && v >= 1 && u <= cam.width - 2 && v <= cam.height - 2) {
          mask[row + x] = 1;
          break;
        }
      }
    }
  }
  const bestCells = largestInscribedRectArea(mask, gw, gh);
  return { area: bestCells * stepA * stepB, bounds: { minA, maxA, minB, maxB } };
}

/** Synthesizes (or loads from disk cache) all view JPEGs and exact ground-truth world metadata for one case. */
export function buildPanoramaCase(one: PanoramaCase): GroundTruthWorld {
  const srcPath = fileOf(one.photo);
  const srcStat = statSync(srcPath);
  const moverPath = one.moverPhoto ? fileOf(one.moverPhoto) : null;
  const strangerPath = one.strangerPhoto ? fileOf(one.strangerPhoto) : null;
  const hash = createHash('sha1')
    .update(JSON.stringify({ v: CACHE_VERSION, one, sz: srcStat.size, m: moverPath && statSync(moverPath).size, s: strangerPath && statSync(strangerPath).size }))
    .digest('hex')
    .slice(0, 16);
  const dir = join(tmpdir(), 'panorama-score', `${one.id}-${hash}`);
  const metaFile = join(dir, 'world.json');
  if (existsSync(metaFile)) {
    const cached = JSON.parse(readFileSync(metaFile, 'utf8')) as GroundTruthWorld;
    if (cached.files.every((f) => existsSync(f.path))) return cached;
  }

  mkdirSync(dir, { recursive: true });
  const rng = mulberry32(one.seed * 2654435761);
  let noiseState = (one.seed * 1664525 + 1013904223) | 0;
  const { photo: srcImg } = loadHandImage(srcPath);
  const { width: srcW, height: srcH, data: srcRgba } = srcImg;
  const srcLin = new Float32Array(srcW * srcH * 3);
  for (let i = 0, p = 0, o = 0; i < srcW * srcH; i += 1, p += 4, o += 3) {
    srcLin[o] = SRGB_TO_LIN[srcRgba[p]!]!;
    srcLin[o + 1] = SRGB_TO_LIN[srcRgba[p + 1]!]!;
    srcLin[o + 2] = SRGB_TO_LIN[srcRgba[p + 2]!]!;
  }

  const { w: viewW, h: viewH } = viewDimensions(one);
  const focalPx = (one.focalMm / 36) * Math.max(viewW, viewH);
  const hfovRad = 2 * Math.atan((viewW * 0.5) / focalPx);
  const vfovRad = 2 * Math.atan((viewH * 0.5) / focalPx);
  const stepYawRad = hfovRad * (1 - one.overlap);
  const stepPitchRad = vfovRad * (1 - (one.rowOverlap ?? 0.35));
  const deg = Math.PI / 180;

  const totalViews = one.rows * one.cols;
  const cameras: VirtualCamera[] = [];
  for (let r = 0; r < one.rows; r += 1) {
    for (let c = 0; c < one.cols; c += 1) {
      const idx = r * one.cols + c;
      const baseYaw = (c - (one.cols - 1) * 0.5) * stepYawRad;
      const basePitch = (r - (one.rows - 1) * 0.5) * stepPitchRad;
      const yawJit = (rng() - 0.5) * 0.04 * hfovRad;
      const pitchJit = (rng() - 0.5) * 2 * Math.min(2.2, one.jitterDeg) * deg;
      const rollRaw = one.baseRollDeg + (rng() - 0.5) * 2 * one.jitterDeg;
      const rollDeg = Math.max(-3, Math.min(3, rollRaw));
      const yawDeg = (baseYaw + yawJit) / deg;
      const pitchDeg = (basePitch + pitchJit) / deg;
      // R = R_y(yaw) * R_x(pitch) * R_z(roll)
      const R = mat3Mul(rodrigues(0, yawDeg * deg, 0), mat3Mul(rodrigues(pitchDeg * deg, 0, 0), rodrigues(0, 0, rollDeg * deg)));
      const frac = totalViews > 1 ? idx / (totalViews - 1) - 0.5 : 0;
      const ev = (frac * 0.7 + (rng() - 0.5) * 0.3) * one.exposureStops;
      const wbDeltaK = (frac * 0.65 + (rng() - 0.5) * 0.35) * one.wbSpreadK;
      const vig = one.vignette * (0.88 + 0.24 * rng());
      cameras.push({
        viewIndex: idx,
        row: r,
        col: c,
        width: viewW,
        height: viewH,
        focalPx,
        yawDeg,
        pitchDeg,
        rollDeg,
        R,
        Rt: mat3T(R),
        ev,
        wbDeltaK,
        vignette: vig,
      });
    }
  }

  // Exact world cylinder coverage bounds across all views.
  const cyl = computePossibleInscribedArea(cameras, 'cylindrical')!;
  const planar = computePossibleInscribedArea(cameras, 'planar');
  const { minA: minTheta, maxA: maxTheta, minB: minY, maxB: maxY } = cyl.bounds;
  const spanTheta = maxTheta - minTheta;
  const spanY = maxY - minY;
  const midTheta = 0.5 * (minTheta + maxTheta);
  const midY = 0.5 * (minY + maxY);
  const worldFocal = Math.min((srcW - 8) / spanTheta, (srcH - 8) / spanY) * 0.96;
  const biasShiftPx = (one.bandBiasY ?? 0) * Math.max(0, srcH - spanY * worldFocal);

  // Optional moving object cut cleanly from `moverPhoto` (same half) and placed at two positions inside overlap (0, 1).
  let moving: MovingPlacement | null = null;
  let moverLin: Float32Array | null = null;
  let moverW = 0;
  let moverH = 0;
  if (one.kind === 'moving' && moverPath && cameras.length >= 2) {
    const loaded = loadHandImage(moverPath).photo;
    moverW = loaded.width;
    moverH = loaded.height;
    moverLin = new Float32Array(moverW * moverH * 3);
    for (let i = 0, p = 0, o = 0; i < moverW * moverH; i += 1, p += 4, o += 3) {
      moverLin[o] = SRGB_TO_LIN[loaded.data[p]!]!;
      moverLin[o + 1] = SRGB_TO_LIN[loaded.data[p + 1]!]!;
      moverLin[o + 2] = SRGB_TO_LIN[loaded.data[p + 2]!]!;
    }
    const camA = 0;
    const camB = 1;
    const midOvTheta = 0.5 * (cameras[camA]!.yawDeg + cameras[camB]!.yawDeg) * deg;
    const ovTheta = hfovRad * one.overlap;
    const halfTheta = Math.min(0.055 * hfovRad, 0.14 * ovTheta);
    const halfY = 0.12 * vfovRad;
    // Moves in the pan direction (left in camA, right in camB) with clean margin on both outer edges of the overlap.
    moving = {
      camA,
      camB,
      thetaA: midOvTheta - 0.18 * ovTheta,
      yA: midY + 0.04 * spanY,
      thetaB: midOvTheta + 0.18 * ovTheta,
      yB: midY + 0.02 * spanY,
      halfTheta,
      halfY,
    };
  }

  // Render each camera view in linear light and save as JPEG (with optional EXIF 35mm focal length).
  const rawFiles: ShotFileSpec[] = [];
  const rgb = new Float32Array(3);
  const movRgb = new Float32Array(3);

  for (const cam of cameras) {
    const rgba = new Uint8Array(cam.width * cam.height * 4);
    const evGain = 2 ** (cam.ev + (one.dimStops ?? 0));
    const [wbR, wbG, wbB] = wbMultipliers(cam.wbDeltaK);
    const gR = evGain * wbR;
    const gG = evGain * wbG;
    const gB = evGain * wbB;
    const R = cam.R;
    const cx = cam.width * 0.5;
    const cy = cam.height * 0.5;
    const invF = 1 / cam.focalPx;
    const invHalfDiagSq = 4 / (cam.width * cam.width + cam.height * cam.height);
    const vig = cam.vignette;
    const noiseAmp = one.noise * 255;
    const mover = moving && (cam.viewIndex === moving.camA || cam.viewIndex === moving.camB) ? moving : null, hasMoverHere = mover !== null;
    const movTheta = mover ? (cam.viewIndex === mover.camA ? mover.thetaA : mover.thetaB) : 0;
    const movY = mover ? (cam.viewIndex === mover.camA ? mover.yA : mover.yB) : 0;

    const r0 = R[0], r1 = R[1], r2 = R[2], r3 = R[3], r4 = R[4], r5 = R[5], r6 = R[6], r7 = R[7], r8 = R[8];
    const halfSrcW = srcW * 0.5;
    const halfSrcH = srcH * 0.5 + biasShiftPx;
    const useFast = cam.width * cam.height > 2_000_000;
    for (let y = 0; y < cam.height; y += 1) {
      const dyPx = y + 0.5 - cy;
      const dy = dyPx * invF;
      const dy2 = dyPx * dyPx;
      const rowOff = y * cam.width * 4;
      const wxBase = r1 * dy + r2;
      const wyBase = r4 * dy + r5;
      const wzBase = r7 * dy + r8;
      for (let x = 0; x < cam.width; x += 1) {
        const dxPx = x + 0.5 - cx;
        const dx = dxPx * invF;
        const wx = r0 * dx + wxBase;
        const wy = r3 * dx + wyBase;
        const wz = r6 * dx + wzBase;
        const theta = Math.atan2(wx, wz);
        const ySlope = wy / Math.sqrt(wx * wx + wz * wz);
        const uSrc = halfSrcW + (theta - midTheta) * worldFocal;
        const vSrc = halfSrcH + (ySlope - midY) * worldFocal;
        if (useFast) sampleLinearBilinear(srcLin, srcW, srcH, uSrc, vSrc, rgb);
        else sampleLinearBicubic(srcLin, srcW, srcH, uSrc, vSrc, rgb);

        if (hasMoverHere && moving && moverLin) {
          const rx = (theta - movTheta) / moving.halfTheta;
          const ry = (ySlope - movY) / moving.halfY;
          const r2 = rx * rx + ry * ry;
          if (r2 < 1.15) {
            const alpha = r2 <= 0.88 ? 1 : Math.max(0, (1.15 - r2) / (1.15 - 0.88));
            const mu = (0.5 + rx * 0.42) * (moverW - 1);
            const mv = (0.5 + ry * 0.42) * (moverH - 1);
            sampleLinearBilinear(moverLin, moverW, moverH, mu, mv, movRgb);
            rgb[0] = rgb[0]! * (1 - alpha) + movRgb[0]! * alpha;
            rgb[1] = rgb[1]! * (1 - alpha) + movRgb[1]! * alpha;
            rgb[2] = rgb[2]! * (1 - alpha) + movRgb[2]! * alpha;
          }
        }

        const r2Corner = (dxPx * dxPx + dy2) * invHalfDiagSq;
        const vFactor = Math.max(0.45, 1 - vig * r2Corner);
        const lr = rgb[0]! * gR * vFactor;
        const lg = rgb[1]! * gG * vFactor;
        const lb = rgb[2]! * gB * vFactor;
        const sr = LIN_LUT[lr <= 0 ? 0 : lr >= 1 ? 4096 : (lr * 4096 + 0.5) | 0]!;
        const sg = LIN_LUT[lg <= 0 ? 0 : lg >= 1 ? 4096 : (lg * 4096 + 0.5) | 0]!;
        const sb = LIN_LUT[lb <= 0 ? 0 : lb >= 1 ? 4096 : (lb * 4096 + 0.5) | 0]!;
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) | 0;
        const nr = GAUSS_LUT[(noiseState >>> 16) & 65535]! * noiseAmp;
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) | 0;
        const ng = GAUSS_LUT[(noiseState >>> 16) & 65535]! * noiseAmp;
        noiseState = (Math.imul(noiseState, 1664525) + 1013904223) | 0;
        const nb = GAUSS_LUT[(noiseState >>> 16) & 65535]! * noiseAmp;
        const p = rowOff + x * 4;
        const pr = (sr + nr + 0.5) | 0;
        const pg = (sg + ng + 0.5) | 0;
        const pb = (sb + nb + 0.5) | 0;
        rgba[p] = pr < 0 ? 0 : pr > 255 ? 255 : pr;
        rgba[p + 1] = pg < 0 ? 0 : pg > 255 ? 255 : pg;
        rgba[p + 2] = pb < 0 ? 0 : pb > 255 ? 255 : pb;
        rgba[p + 3] = 255;
      }
    }

    let bytes = encodeJpegFast(rgba, cam.width, cam.height, 94);
    if (one.withExif) bytes = spliceExifFocal35mm(bytes, one.focalMm);
    const name = `shot-${String(cam.viewIndex + 1).padStart(2, '0')}.jpg`;
    const filePath = join(dir, name);
    writeFileSync(filePath, bytes);
    rawFiles.push({ name, path: filePath, isStranger: false });
  }

  let strangerName: string | null = null;
  if (one.kind === 'stranger' && strangerPath) {
    const loaded = loadHandImage(strangerPath).photo;
    // Resize stranger to match view dimensions so it looks like a real photo from the same camera.
    const sw = loaded.width, sh = loaded.height;
    const sLin = new Float32Array(sw * sh * 3);
    for (let i = 0, p = 0, o = 0; i < sw * sh; i += 1, p += 4, o += 3) {
      sLin[o] = SRGB_TO_LIN[loaded.data[p]!]!;
      sLin[o + 1] = SRGB_TO_LIN[loaded.data[p + 1]!]!;
      sLin[o + 2] = SRGB_TO_LIN[loaded.data[p + 2]!]!;
    }
    const outRgba = new Uint8Array(viewW * viewH * 4);
    const scale = Math.max(viewW / sw, viewH / sh);
    const cropW = viewW / scale, cropH = viewH / scale;
    const ox = (sw - cropW) * 0.5, oy = (sh - cropH) * 0.5;
    for (let y = 0; y < viewH; y += 1) {
      const sy = oy + ((y + 0.5) / viewH) * cropH;
      const rowOff = y * viewW * 4;
      for (let x = 0; x < viewW; x += 1) {
        const sx = ox + ((x + 0.5) / viewW) * cropW;
        sampleLinearBicubic(sLin, sw, sh, sx, sy, rgb);
        const p = rowOff + x * 4;
        outRgba[p] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[0]! * 4096)))]!;
        outRgba[p + 1] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[1]! * 4096)))]!;
        outRgba[p + 2] = LIN_LUT[Math.max(0, Math.min(4096, Math.round(rgb[2]! * 4096)))]!;
        outRgba[p + 3] = 255;
      }
    }
    let bytes = encodeJpegFast(outRgba, viewW, viewH, 94);
    if (one.withExif) bytes = spliceExifFocal35mm(bytes, one.focalMm);
    strangerName = 'extra-shot';
    const filePath = join(dir, `${strangerName}.jpg`);
    writeFileSync(filePath, bytes);
    rawFiles.push({ name: `${strangerName}.jpg`, path: filePath, isStranger: true });
  }

  // Deterministic non-trivial shuffle when `one.shuffle` is set.
  const files = [...rawFiles];
  if (one.shuffle && files.length >= 3) {
    for (let i = files.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [files[i], files[j]] = [files[j]!, files[i]!];
    }
  }

  const world: GroundTruthWorld = {
    caseId: one.id,
    sourcePhoto: one.photo,
    srcWidth: srcW,
    srcHeight: srcH,
    worldFocal,
    midTheta,
    midY: midY - biasShiftPx / worldFocal,
    cameras,
    moving,
    strangerName,
    possibleAreaCyl: cyl.area,
    possibleAreaPlanar: planar ? planar.area : null,
    cylBounds: { minTheta, maxTheta, minY, maxY },
    planarBounds: planar ? { minX: planar.bounds.minA, maxX: planar.bounds.maxA, minY: planar.bounds.minB, maxY: planar.bounds.maxB } : null,
    files,
  };
  writeFileSync(metaFile, JSON.stringify(world, null, 1));
  return world;
}
