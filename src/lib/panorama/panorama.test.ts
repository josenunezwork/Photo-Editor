import { describe, expect, it } from 'vitest';

import { computePanoramaAutoTiltDegAsync } from '@/ui/dialogs/panoramaAutoLevel';

import { createBitmapPixelReader, type PixelReadSurface } from './bitmapPixelReader';
import {
  computeGlobalColorGains,
  computePanoramaSeamMap,
  createPanoramaBlendScratch,
  renderPanoramaRegion,
  sourceBoundsForPanoramaTile,
  type RgbaSourceImage,
} from './panoramaBlend';
import { extractPanoramaFeatures, matchFeaturePair, matchPairDenseFallback, rgbaToLuminance } from './panoramaFeatures';
import {
  classifyExcludedPhoto,
  computePanoramaBounds,
  panoramaPointToSource,
  placeManualPanoramaShot,
  rodrigues,
  solvePanoramaGeometry,
  sourcePointToPanorama,
  type SolvedPanoramaGeometry,
} from './panoramaGeometry';
import {
  choosePanoramaProjection,
  measureProjectionStretch,
  preservePanoramaProjectionIfSafe,
  projectionKindForParams,
  projectWorldRayToPanorama,
  unprojectPanoramaToWorldRay,
  type PanoramaProjectionParams,
} from './panoramaProjection';

/** A wide scene with roofs, windows and pillars, for any direction one looks in. */
function sceneAt(theta: number, ySlope: number): [number, number, number] {
  const sky = ySlope < -0.05;
  const u = theta * 140;
  const v = ySlope * 140;
  const grid = ((Math.floor(u / 7) + Math.floor(v / 7)) & 1) === 0 ? 0.16 : -0.14;
  const fine = Math.sin(u * 0.85) * Math.cos(v * 0.92) * 0.15 + Math.sin(u * 1.9 + v * 1.3) * 0.12;
  const ridge = Math.abs(ySlope - (0.04 * Math.sin(theta * 5) - 0.06)) < 0.012 ? 0.25 : 0;
  const pillar = Math.abs(((theta * 100) % 12 + 12) % 12 - 6) < 0.45 && ySlope > -0.18 && ySlope < 0.22 ? -0.22 : 0;
  const inRange = (value: number) => Math.max(0.05, Math.min(0.95, value));
  return [
    inRange((sky ? 0.42 + 0.18 * Math.sin(theta * 3.1) : 0.28 + 0.1 * Math.cos(theta * 2.2)) + grid + fine + ridge + pillar),
    inRange((sky ? 0.52 + 0.12 * Math.cos(theta * 2.7) : 0.34 + 0.12 * Math.sin(theta * 4.5 + ySlope * 5)) + grid * 0.85 - fine * 0.5 + ridge + pillar),
    inRange((sky ? 0.68 - 0.12 * ySlope : 0.26 + 0.08 * Math.cos(theta * 5.3 - ySlope * 4)) - grid * 0.6 + fine * 0.8 + ridge * 0.7 + pillar),
  ];
}

interface Shot {
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly gain: readonly [number, number, number];
  /** Optional linear corner darkening `1 - vignette * r^2` at corners (`r = 1`). */
  readonly vignette?: number;
  /** Where a person in red stands in this photo. */
  readonly walker?: { readonly x: number; readonly y: number };
}

function takePhoto(w: number, h: number, focalPx: number, { gain, pitch, roll, vignette = 0, walker, yaw }: Shot): Uint8Array {
  const rad = Math.PI / 180;
  const R = rodrigues(0, yaw * rad, 0);
  const Rp = rodrigues(pitch * rad, 0, roll * rad);
  const turn = (row: number, x: number, y: number) => {
    const at = (col: number) => R[row * 3]! * Rp[col]! + R[row * 3 + 1]! * Rp[3 + col]! + R[row * 3 + 2]! * Rp[6 + col]!;
    return at(0) * x + at(1) * y + at(2);
  };
  const invHalfDiagSq = 4 / (w * w + h * h);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const dyPx = y - h * 0.5;
    for (let x = 0; x < w; x += 1) {
      const dxPx = x - w * 0.5;
      const dx = dxPx / focalPx;
      const dy = dyPx / focalPx;
      const wx = turn(0, dx, dy);
      const wz = turn(2, dx, dy);
      const color = walker && Math.abs(x - walker.x) <= 10 && Math.abs(y - walker.y) <= 28
        ? [0.95, 0.03, 0.02]
        : sceneAt(Math.atan2(wx, wz), turn(1, dx, dy) / Math.hypot(wx, wz));
      const vFactor = vignette > 0 ? Math.max(0.45, 1 - vignette * (dxPx * dxPx + dyPx * dyPx) * invHalfDiagSq) : 1;
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = Math.round(Math.min(1, color[c]! * gain[c]! * vFactor) ** (1 / 2.2) * 255);
      out[p + 3] = 255;
    }
  }
  return out;
}

function photoOfSomethingElse(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.round(128 + 90 * Math.sin(x * 0.21 + y * 0.37) * Math.cos(y * 0.19));
      out.set([v, (255 - v) >> 1, Math.round(40 + (x / w) * 180), 255], (y * w + x) * 4);
    }
  }
  return out;
}

/** The whole way from the photos to the seams, as the worker goes it. */
function joinPhotos(photos: readonly Uint8Array[], w: number, h: number, maxFeatures: number) {
  const grays = photos.map((photo) => rgbaToLuminance(photo, w, h));
  const features = photos.map((photo, index) => extractPanoramaFeatures(grays[index]!, photo, maxFeatures));
  const pairs = photos.flatMap((_, i) => photos.slice(i + 1).map((__, offset) => {
    const j = i + 1 + offset;
    return matchFeaturePair(i, j, features[i]!, features[j]!, grays[i]!, grays[j]!);
  }));
  const dims = photos.map(() => ({ fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null }));
  const solved = solvePanoramaGeometry(dims, features, pairs);
  if (!solved.ok) throw new Error(solved.message);
  const geometry: SolvedPanoramaGeometry = solved;
  const bounds = computePanoramaBounds(geometry, 0);
  const sources = geometry.cameras.map((camera): RgbaSourceImage => ({
    data: photos[camera.shotIndex]!, width: w, height: h, originX: 0, originY: 0, scaleX: 1, scaleY: 1,
  }));
  const gains = computeGlobalColorGains(geometry, bounds, sources);
  return { bounds, gains, geometry, seams: computePanoramaSeamMap(geometry, bounds, sources, gains), sources };
}

describe('joining photos into a panorama', () => {
  it('finds the order, leaves out the photo that does not belong, evens out the light, and shows a walker once', () => {
    const w = 200;
    const h = 144;
    const right = takePhoto(w, h, 220, { yaw: 18, pitch: 0.5, roll: 0.5, gain: [1.05, 1.05, 1.08] });
    // The same person stands in the part that the left and the middle photo share, a step further on.
    const left = takePhoto(w, h, 220, { yaw: -18, pitch: 0.5, roll: 1, gain: [1, 1, 1], walker: { x: 120, y: 72 } });
    const middle = takePhoto(w, h, 220, { yaw: 0, pitch: -0.5, roll: -0.5, gain: [0.78, 0.68, 0.58], walker: { x: 64, y: 72 } });
    const { bounds, gains, geometry, seams, sources } = joinPhotos([right, photoOfSomethingElse(w, h), left, middle], w, h, 300);

    expect(geometry.orderedIndices).toEqual([2, 3, 0]);
    expect(geometry.excludedIndices).toEqual([1]);
    expect(gains[1]!.b).toBeGreaterThan(gains[1]!.r * 1.15);

    const out = new Uint8Array(bounds.cropW * bounds.cropH * 4);
    renderPanoramaRegion(out, geometry, seams, gains, sources, {
      outWidth: bounds.cropW,
      outHeight: bounds.cropH,
      tileX: 0,
      tileY: 0,
      tileW: bounds.cropW,
      tileH: bounds.cropH,
      panOriginX: bounds.minX + bounds.cropX,
      panOriginY: bounds.minY + bounds.cropY,
      fullUnitsPerOutPx: 1,
      horizonTiltDeg: 0,
      pyramidLevels: 5,
      bicubic: true,
    });
    let red = 0;
    for (let i = 0; i < out.length; i += 4) if (out[i]! > 190 && out[i + 1]! < 95 && out[i + 2]! < 95) red += 1;
    // One whole person is about 1,200 pixels; two would be 2,400.
    expect(red).toBeGreaterThan(950);
    expect(red).toBeLessThan(1500);
  });

  it('gives the same picture in tiles as in one piece, cut, uncut and tilted', () => {
    const w = 140;
    const h = 100;
    const photos = [
      takePhoto(w, h, 155, { yaw: -21, pitch: 0.8, roll: -1, gain: [0.95, 1, 1.04] }),
      takePhoto(w, h, 155, { yaw: -7, pitch: -0.6, roll: 0.9, gain: [1.05, 1, 0.96] }),
      takePhoto(w, h, 155, { yaw: 7, pitch: 0.5, roll: -0.7, gain: [0.96, 1, 1.03] }),
      takePhoto(w, h, 155, { yaw: 21, pitch: -0.9, roll: 1.1, gain: [1.04, 1, 0.97] }),
    ];
    const { bounds: level, gains, geometry, seams, sources } = joinPhotos(photos, w, h, 240);
    const tileSize = 72;
    const pad = 64;
    const scratch = createPanoramaBlendScratch();

    for (const { cut, tilt } of [{ cut: false, tilt: 0 }, { cut: false, tilt: 4 }, { cut: true, tilt: 0 }]) {
      const bounds = tilt === 0 ? level : computePanoramaBounds(geometry, tilt);
      const outWidth = cut ? bounds.cropW : bounds.uncroppedFullW;
      const outHeight = cut ? bounds.cropH : bounds.uncroppedFullH;
      const spec = {
        outWidth,
        outHeight,
        panOriginX: bounds.minX + (cut ? bounds.cropX : 0),
        panOriginY: bounds.minY + (cut ? bounds.cropY : 0),
        fullUnitsPerOutPx: 1,
        horizonTiltDeg: tilt,
        pyramidLevels: 5,
        bicubic: true,
      };
      const whole = new Uint8Array(outWidth * outHeight * 4);
      renderPanoramaRegion(whole, geometry, seams, gains, sources, { ...spec, tileX: 0, tileY: 0, tileW: outWidth, tileH: outHeight });

      const tiled = new Uint8Array(outWidth * outHeight * 4);
      for (let tileX = 0; tileX < outWidth; tileX += tileSize) {
        for (let tileY = 0; tileY < outHeight; tileY += tileSize) {
          const tileW = Math.min(tileSize, outWidth - tileX);
          const tileH = Math.min(tileSize, outHeight - tileY);
          const left = Math.max(0, tileX - pad);
          const top = Math.max(0, tileY - pad);
          const parts = geometry.cameras.map((camera): RgbaSourceImage | null => {
            const at = sourceBoundsForPanoramaTile(
              camera, geometry, left, top, Math.min(outWidth, tileX + tileW + pad) - left, Math.min(outHeight, tileY + tileH + pad) - top,
              spec.panOriginX, spec.panOriginY, 1, tilt,
            );
            if (!at) return null;
            const data = new Uint8Array(at.w * at.h * 4);
            for (let row = 0; row < at.h; row += 1) {
              const from = ((at.y + row) * w + at.x) * 4;
              data.set(photos[camera.shotIndex]!.subarray(from, from + at.w * 4), row * at.w * 4);
            }
            return { data, width: at.w, height: at.h, originX: at.x, originY: at.y, scaleX: 1, scaleY: 1 };
          });
          const tile = new Uint8Array(tileW * tileH * 4);
          renderPanoramaRegion(tile, geometry, seams, gains, parts, { ...spec, tileX, tileY, tileW, tileH, dstIsTileLocal: true, scratch });
          for (let y = 0; y < tileH; y += 1) {
            tiled.set(tile.subarray(y * tileW * 4, (y + 1) * tileW * 4), ((tileY + y) * outWidth + tileX) * 4);
          }
        }
      }

      let missing = 0;
      let farthest = 0;
      for (let i = 0; i < whole.length; i += 4) {
        if (whole[i + 3] !== tiled[i + 3]) missing += 1;
        else if (whole[i + 3]) for (let c = 0; c < 3; c += 1) farthest = Math.max(farthest, Math.abs(whole[i + c]! - tiled[i + c]!));
      }
      expect(missing).toBe(0);
      expect(farthest).toBeLessThanOrEqual(3);
    }
  });

  it('matches wide-angle 24 mm landscape overlaps and compensates radial corner vignetting', () => {
    const w = 210;
    const h = 140;
    // 24 mm full-frame equivalent: focalPx = (24 / 36) * 210 = 140, HFOV = 73.7 deg, 40 deg yaw step (~45 % overlap).
    // At 40 deg yaw, far non-overlapping corners of shot 0 sit ~68 deg off shot 1's axis (Jacobian det > 10),
    // which previously tripped isSaneHomography and rejected the entire pair.
    const focalPx = 140;
    const hash2 = (ix: number, iy: number, s: number) => {
      let n = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(s, 1442695041);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const valueNoise = (x: number, y: number, s: number) => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(ix, iy, s);
      const b = hash2(ix + 1, iy, s);
      const c = hash2(ix, iy + 1, s);
      const d = hash2(ix + 1, iy + 1, s);
      return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
    };
    const wideScene = (theta: number, ySlope: number): [number, number, number] => {
      const u = theta * 14;
      const v = ySlope * 14;
      const f = (s: number) => 0.62 * valueNoise(u, v, s) + 0.38 * valueNoise(u * 2.7, v * 2.7, s + 7);
      const bx = Math.floor(u * 1.6);
      const by = Math.floor(v * 1.6);
      const tile = hash2(bx, by, 99) > 0.45 ? (hash2(bx, by, 101) - 0.5) * 0.45 : 0;
      const clamp = (x: number) => Math.max(0.06, Math.min(0.94, x));
      return [
        clamp(0.14 + 0.74 * f(1) + tile),
        clamp(0.14 + 0.74 * f(2) - tile * 0.5),
        clamp(0.14 + 0.74 * f(3) + tile * 0.3),
      ];
    };
    const shootWide = (yaw: number, gain: readonly [number, number, number]) => {
      const R = rodrigues(0, (yaw * Math.PI) / 180, 0);
      const invHalfDiagSq = 4 / (w * w + h * h);
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        const dyPx = y - h * 0.5;
        for (let x = 0; x < w; x += 1) {
          const dxPx = x - w * 0.5;
          const dx = dxPx / focalPx;
          const dy = dyPx / focalPx;
          const wx = R[0] * dx + R[2];
          const wz = R[6] * dx + R[8];
          const col = wideScene(Math.atan2(wx, wz), dy / Math.hypot(wx, wz));
          const vf = Math.max(0.45, 1 - 0.26 * (dxPx * dxPx + dyPx * dyPx) * invHalfDiagSq);
          const p = (y * w + x) * 4;
          for (let c = 0; c < 3; c += 1) out[p + c] = Math.round(Math.min(1, col[c]! * gain[c]! * vf) ** (1 / 2.2) * 255);
          out[p + 3] = 255;
        }
      }
      return out;
    };
    const photos = [
      shootWide(-40, [1, 1, 1]),
      shootWide(0, [0.92, 0.95, 1.0]),
      shootWide(40, [1.06, 1.02, 0.96]),
    ];
    const { gains, geometry } = joinPhotos(photos, w, h, 300);

    expect(geometry.orderedIndices).toEqual([0, 1, 2]);
    expect(geometry.excludedIndices).toEqual([]);
    // 1 - 0.26*r^2 corresponds to exp(-v*r^2) with v ~ 0.29 across the overlap radii.
    expect(gains[0]!.vignette ?? 0).toBeGreaterThan(0.20);
    expect(gains[0]!.vignette ?? 0).toBeLessThan(0.38);
  });

  it('clears a reused tile canvas before reading same-size transparent PNG/WebP tiles', () => {
    // Minimal source-over canvas model mirroring Canvas2D reuse semantics: same-size drawImage composites onto prior pixels unless cleared.
    const makeFakeSurface = (initW: number, initH: number): PixelReadSurface => {
      let curW = initW;
      let curH = initH;
      let buf = new Uint8ClampedArray(curW * curH * 4);
      const ctx = {
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'low' as ImageSmoothingQuality,
        clearRect: (x: number, y: number, rw: number, rh: number) => {
          for (let py = y; py < y + rh; py += 1) {
            for (let px = x; px < x + rw; px += 1) {
              const p = (py * curW + px) * 4;
              buf[p] = 0; buf[p + 1] = 0; buf[p + 2] = 0; buf[p + 3] = 0;
            }
          }
        },
        drawImage: (image: CanvasImageSource) => {
          const src = image as unknown as Uint8ClampedArray;
          for (let p = 0; p < buf.length; p += 4) {
            const sa = src[p + 3]! / 255;
            const da = buf[p + 3]! / 255;
            const oa = sa + da * (1 - sa);
            if (oa <= 0) continue;
            buf[p] = Math.round((src[p]! * sa + buf[p]! * da * (1 - sa)) / oa);
            buf[p + 1] = Math.round((src[p + 1]! * sa + buf[p + 1]! * da * (1 - sa)) / oa);
            buf[p + 2] = Math.round((src[p + 2]! * sa + buf[p + 2]! * da * (1 - sa)) / oa);
            buf[p + 3] = Math.round(oa * 255);
          }
        },
        getImageData: () => ({ data: new Uint8ClampedArray(buf) }),
      };
      return {
        get width() { return curW; },
        set width(v: number) { curW = v; buf = new Uint8ClampedArray(curW * curH * 4); },
        get height() { return curH; },
        set height(v: number) { curH = v; buf = new Uint8ClampedArray(curW * curH * 4); },
        getContext: () => ctx,
      };
    };

    const read = createBitmapPixelReader(makeFakeSurface);
    const opaqueRed = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
    const transparentBlue = new Uint8ClampedArray([0, 0, 0, 0, 0, 80, 240, 128, 0, 0, 0, 0, 0, 80, 240, 255]);

    const first = read(opaqueRed as unknown as CanvasImageSource, 0, 0, 2, 2, 2, 2);
    expect([...first.slice(0, 4)]).toEqual([255, 0, 0, 255]);

    // Consecutive same-size read must not ghost opaqueRed into transparent or semi-transparent pixels.
    const second = read(transparentBlue as unknown as CanvasImageSource, 0, 0, 2, 2, 2, 2);
    expect([...second.slice(0, 8)]).toEqual([0, 0, 0, 0, 0, 80, 240, 128]);
    expect([...second.slice(8, 16)]).toEqual([0, 0, 0, 0, 0, 80, 240, 255]);
  });

  it('levels narrow 50 mm 2x2 grids and keeps pitched-up skyline pans vertical', () => {
    const rad = Math.PI / 180;
    const mul3 = (A: readonly number[], B: readonly number[]): number[] => [
      A[0]! * B[0]! + A[1]! * B[3]! + A[2]! * B[6]!, A[0]! * B[1]! + A[1]! * B[4]! + A[2]! * B[7]!, A[0]! * B[2]! + A[1]! * B[5]! + A[2]! * B[8]!,
      A[3]! * B[0]! + A[4]! * B[3]! + A[5]! * B[6]!, A[3]! * B[1]! + A[4]! * B[4]! + A[5]! * B[7]!, A[3]! * B[2]! + A[4]! * B[5]! + A[5]! * B[8]!,
      A[6]! * B[0]! + A[7]! * B[3]! + A[8]! * B[6]!, A[6]! * B[1]! + A[7]! * B[4]! + A[8]! * B[7]!, A[6]! * B[2]! + A[7]! * B[5]! + A[8]! * B[8]!,
    ];
    const solveSynthetic = (w: number, h: number, f: number, poses: readonly { yaw: number; pitch: number; roll: number }[]) => {
      const c2w = poses.map((p) => mul3(rodrigues(0, p.yaw * rad, 0), mul3(rodrigues(p.pitch * rad, 0, 0), rodrigues(0, 0, p.roll * rad))));
      const project = (R: readonly number[], dir: readonly [number, number, number]) => {
        const cx = R[0]! * dir[0] + R[3]! * dir[1] + R[6]! * dir[2];
        const cy = R[1]! * dir[0] + R[4]! * dir[1] + R[7]! * dir[2];
        const cz = R[2]! * dir[0] + R[5]! * dir[1] + R[8]! * dir[2];
        if (cz <= 0.1) return null;
        const x = f * (cx / cz) + w * 0.5;
        const y = f * (cy / cz) + h * 0.5;
        return x >= 10 && x <= w - 10 && y >= 10 && y <= h - 10 ? { x, y } : null;
      };
      const dirs: [number, number, number][] = [];
      for (let ay = -30; ay <= 40; ay += 4) {
        for (let ax = -55; ax <= 55; ax += 4) {
          const tx = Math.tan(ax * rad);
          const ty = Math.tan(ay * rad);
          const inv = 1 / Math.hypot(tx, ty, 1);
          dirs.push([tx * inv, ty * inv, inv]);
        }
      }
      const pairs = [];
      for (let i = 0; i < poses.length; i += 1) {
        for (let j = i + 1; j < poses.length; j += 1) {
          const inliers = [];
          for (const d of dirs) {
            const p1 = project(c2w[i]!, d);
            const p2 = project(c2w[j]!, d);
            if (p1 && p2) inliers.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
          }
          const RjT = [c2w[j]![0]!, c2w[j]![3]!, c2w[j]![6]!, c2w[j]![1]!, c2w[j]![4]!, c2w[j]![7]!, c2w[j]![2]!, c2w[j]![5]!, c2w[j]![8]!];
          const K = [f, 0, w * 0.5, 0, f, h * 0.5, 0, 0, 1];
          const Kinv = [1 / f, 0, -w * 0.5 / f, 0, 1 / f, -h * 0.5 / f, 0, 0, 1];
          const Hraw = mul3(K, mul3(mul3(RjT, c2w[i]!), Kinv));
          const H = Hraw.map((v) => v / Hraw[8]!) as [number, number, number, number, number, number, number, number, number];
          pairs.push({ i, j, matched: inliers.length >= 12, hIJ: inliers.length >= 12 ? H : null, inliers, rejectReason: 'none' as const });
        }
      }
      const dims = poses.map(() => ({ fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: f }));
      const feats = poses.map(() => ({ width: w, height: h, keypoints: [], hist: new Float32Array(19) }));
      const solved = solvePanoramaGeometry(dims, feats, pairs);
      expect(solved.ok).toBe(true);
      if (!solved.ok) throw new Error(solved.message);
      // True world-down (0, 1, 0) mapped into solved world via M = R_solved * R_gt^T for shot 0.
      const cam0 = solved.cameras.find((c) => c.shotIndex === 0)!;
      const g0 = c2w[0]!;
      const M1 = cam0.R[0] * g0[3]! + cam0.R[1] * g0[4]! + cam0.R[2] * g0[5]!;
      const M4 = cam0.R[3] * g0[3]! + cam0.R[4] * g0[4]! + cam0.R[5] * g0[5]!;
      return {
        rollErrDeg: Math.abs(Math.asin(Math.max(-1, Math.min(1, M1)))) / rad,
        worldDownErrDeg: Math.acos(Math.max(-1, Math.min(1, M4))) / rad,
      };
    };

    // 2x2 50 mm upright grid (row step ~0.31 rad) with uniform -2.4 deg roll must level cleanly.
    const grid50 = solveSynthetic(300, 450, 625, [
      { yaw: -9, pitch: -13, roll: -2.4 },
      { yaw: 9, pitch: -13, roll: -2.4 },
      { yaw: -9, pitch: 13, roll: -2.4 },
      { yaw: 9, pitch: 13, roll: -2.4 },
    ]);
    expect(grid50.worldDownErrDeg).toBeLessThan(1.0);

    // Handheld 2x2 upright 35 mm grid whose rows have ~1.8 deg pitch jitter (~4 deg row chord) must not tilt past 1.2 deg.
    const jitteredGrid = solveSynthetic(300, 450, 437.5, [
      { yaw: -12.8, pitch: -16.5, roll: 0.5 },
      { yaw: 12.7, pitch: -18.5, roll: 0.5 },
      { yaw: -12.8, pitch: 18.0, roll: 2.2 },
      { yaw: 11.6, pitch: 16.3, roll: 1.0 },
    ]);
    expect(jitteredGrid.rollErrDeg).toBeLessThan(1.2);

    // 5-view skyline pan pitched uniformly 15 deg up with -2.4 deg roll must stay vertical (no 15 deg lean).
    const skyline = solveSynthetic(400, 300, 360, [
      { yaw: -40, pitch: 15, roll: -2.4 },
      { yaw: -20, pitch: 15, roll: -2.4 },
      { yaw: 0, pitch: 15, roll: -2.4 },
      { yaw: 20, pitch: 15, roll: -2.4 },
      { yaw: 40, pitch: 15, roll: -2.4 },
    ]);
    expect(skyline.rollErrDeg).toBeLessThan(0.5);
    expect(skyline.worldDownErrDeg).toBeLessThan(1.2);
  });

  it('auto-levels rolled 2-view architectural scenes, abstains on diagonals, and locks k1 on 2-view no-EXIF sparse overlaps', async () => {
    // 1. Rolled +2.5 deg architectural horizon + columns -> auto-tilt corrects within 0.6 deg.
    const w = 360;
    const h = 180;
    const drawRotated = (deg: number, diagOnly: boolean): Uint8Array => {
      const out = new Uint8Array(w * h * 4);
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const rx = (x - w * 0.5) * c + (y - h * 0.5) * s;
          const ry = -(x - w * 0.5) * s + (y - h * 0.5) * c;
          let v = 140;
          if (diagOnly) {
            v = ((Math.floor((rx + ry) / 18) & 1) === 0) ? 210 : 60;
          } else {
            const horiz = ry < -12 ? 220 : ry > 24 ? 70 : 145;
            const col = Math.abs(((rx % 48) + 48) % 48 - 24) < 3 ? -85 : 0;
            v = Math.max(20, Math.min(240, horiz + col));
          }
          const p = (y * w + x) * 4;
          out[p] = v; out[p + 1] = v; out[p + 2] = v; out[p + 3] = 255;
        }
      }
      return out;
    };
    const signal = new AbortController().signal;
    const rolled = drawRotated(2.5, false);
    const fixDeg = await computePanoramaAutoTiltDegAsync(rolled, w, h, 'full', signal);
    expect(Math.abs(fixDeg + 2.5)).toBeLessThan(0.6);

    const diag = drawRotated(0, true);
    expect(Math.abs(await computePanoramaAutoTiltDegAsync(diag, w, h, 'full', signal))).toBeLessThan(0.5);

    // 2. 2-view no-EXIF pair whose correspondences lie inside the central 40% with noise locks k1 = 0 and keeps focal sane.
    const fw = 400;
    const fh = 300;
    const trueF = 480;
    const rad = Math.PI / 180;
    const R0 = rodrigues(0, -10 * rad, 0);
    const R1 = rodrigues(0, 10 * rad, 0);
    const mul3 = (A: readonly number[], B: readonly number[]): number[] => [
      A[0]! * B[0]! + A[1]! * B[3]! + A[2]! * B[6]!, A[0]! * B[1]! + A[1]! * B[4]! + A[2]! * B[7]!, A[0]! * B[2]! + A[1]! * B[5]! + A[2]! * B[8]!,
      A[3]! * B[0]! + A[4]! * B[3]! + A[5]! * B[6]!, A[3]! * B[1]! + A[4]! * B[4]! + A[5]! * B[7]!, A[3]! * B[2]! + A[4]! * B[5]! + A[5]! * B[8]!,
      A[6]! * B[0]! + A[7]! * B[3]! + A[8]! * B[6]!, A[6]! * B[1]! + A[7]! * B[4]! + A[8]! * B[7]!, A[6]! * B[2]! + A[7]! * B[5]! + A[8]! * B[8]!,
    ];
    const R1T = [R1[0], R1[3], R1[6], R1[1], R1[4], R1[7], R1[2], R1[5], R1[8]];
    const K = [trueF, 0, fw * 0.5, 0, trueF, fh * 0.5, 0, 0, 1];
    const Kinv = [1 / trueF, 0, -(fw * 0.5) / trueF, 0, 1 / trueF, -(fh * 0.5) / trueF, 0, 0, 1];
    const Hraw = mul3(K, mul3(mul3(R1T, R0), Kinv));
    const H = Hraw.map((v) => v / Hraw[8]!) as [number, number, number, number, number, number, number, number, number];
    const inliers = [];
    for (let gy = -4; gy <= 4; gy += 1) {
      for (let gx = -3; gx <= 3; gx += 1) {
        const x1 = fw * 0.58 + gx * 12;
        const y1 = fh * 0.5 + gy * 12;
        const wH = H[6] * x1 + H[7] * y1 + H[8];
        const nx = Math.sin(gx * 13.7 + gy * 7.3) * 0.45;
        const ny = Math.cos(gx * 5.1 - gy * 11.9) * 0.45;
        inliers.push({ x1, y1, x2: (H[0] * x1 + H[1] * y1 + H[2]) / wH + nx, y2: (H[3] * x1 + H[4] * y1 + H[5]) / wH + ny });
      }
    }
    const solved = solvePanoramaGeometry(
      [
        { fullWidth: fw, fullHeight: fh, workWidth: fw, workHeight: fh, exifFocalFullPx: null },
        { fullWidth: fw, fullHeight: fh, workWidth: fw, workHeight: fh, exifFocalFullPx: null },
      ],
      [{ width: fw, height: fh, keypoints: [], hist: new Float32Array(20) }, { width: fw, height: fh, keypoints: [], hist: new Float32Array(20) }],
      [{ i: 0, j: 1, matched: true, hIJ: H, inliers, rejectReason: 'none' }],
    );
    expect(solved.ok).toBe(true);
    if (!solved.ok) throw new Error(solved.message);
    expect(Math.abs(solved.cameras[0]!.k1)).toBeLessThan(0.005);
    expect(Math.abs(solved.outputFocalFullPx - trueF) / trueF).toBeLessThan(0.15);
  });

  it('rescues smooth low-frequency end overlaps with dense fallback, rejects strangers, and places excluded shots manually', () => {
    const w = 180;
    const h = 120;
    const focalPx = 190;
    // Smooth low-frequency scene (gentle gradient ridges, zero sharp Harris corners) + unrelated stranger.
    const smoothShot = (yawDeg: number) => {
      const R = rodrigues(0, (yawDeg * Math.PI) / 180, 0);
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = (x - w * 0.5) / focalPx;
          const dy = (y - h * 0.5) / focalPx;
          const wx = R[0] * dx + R[2];
          const wz = R[6] * dx + R[8];
          const th = Math.atan2(wx, wz);
          const ys = dy / Math.hypot(wx, wz);
          const v = 0.5 + 0.25 * Math.sin(th * 6.5) * Math.cos(ys * 5.2) + 0.18 * Math.cos(th * 11.3 - ys * 7.4);
          const byte = Math.max(12, Math.min(242, Math.round(v * 255)));
          const p = (y * w + x) * 4;
          out[p] = byte; out[p + 1] = byte; out[p + 2] = byte; out[p + 3] = 255;
        }
      }
      return out;
    };
    const left = smoothShot(-14);
    const right = smoothShot(14);
    const stranger = photoOfSomethingElse(w, h);
    const gL = rgbaToLuminance(left, w, h);
    const gR = rgbaToLuminance(right, w, h);
    const gS = rgbaToLuminance(stranger, w, h);
    const fL = extractPanoramaFeatures(gL, left, 240);
    const fR = extractPanoramaFeatures(gR, right, 240);
    const fS = extractPanoramaFeatures(gS, stranger, 240);
    const normF = focalPx / w;

    const fbGood = matchPairDenseFallback(0, 1, fL, fR, gL, gR, normF, normF);
    expect(fbGood.matched).toBe(true);
    const fbStranger = matchPairDenseFallback(0, 2, fL, fS, gL, gS, normF, normF);
    expect(fbStranger.matched).toBe(false);

    // Manual placement beside left neighbor adds the excluded shot cleanly, and unrelated strangers are not blamed on smoothness.
    const dims = [0, 1, 2].map(() => ({ fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: focalPx }));
    const solved = solvePanoramaGeometry(dims, [fL, fR, fS], [fbGood]);
    expect(solved.ok).toBe(true);
    if (!solved.ok) throw new Error(solved.message);
    expect(solved.excludedIndices).toEqual([2]);
    expect(classifyExcludedPhoto(2, solved, [fL, fR, fS], [fbGood]).reason).toBe('different-scene');
    const smoothHist = new Float32Array(fL.hist.length);
    smoothHist[8] = 0.5;
    smoothHist[9] = 0.35;
    smoothHist[10] = 0.15;
    smoothHist.set(fL.hist.slice(16), 16);
    const fWall = { ...fL, hist: smoothHist };
    const fNeighbor = { ...fL, hist: smoothHist };
    expect(classifyExcludedPhoto(2, solved, [fNeighbor, fR, fWall], [fbGood]).reason).toBe('low-detail');
    const placed = placeManualPanoramaShot(solved, 2, dims[2]!, 'left', 0.3, 0);
    expect(placed.orderedIndices).toEqual([2, 0, 1]);
    expect(placed.excludedIndices).toEqual([]);

    // Vertical stack manual placement offsets pitch rather than yaw.
    const vertPlaced = placeManualPanoramaShot({ ...solved, isVertical: true }, 2, dims[2]!, 'right', 0.3, 0);
    const lastCam = vertPlaced.cameras[vertPlaced.cameras.length - 1]!;
    const prevCam = vertPlaced.cameras[vertPlaced.cameras.length - 2]!;
    const pitchDiff = Math.abs(Math.atan2(lastCam.R[5], Math.hypot(lastCam.R[2], lastCam.R[8])) - Math.atan2(prevCam.R[5], Math.hypot(prevCam.R[2], prevCam.R[8])));
    expect(pitchDiff).toBeGreaterThan(0.15);
  });

  it('evens out 0.6-stop exposure and 0.25 polynomial vignetting across a 2-view overlap with < 4.5/255 seam step', () => {
    const w = 160;
    const h = 112;
    const photos = [
      takePhoto(w, h, 176, { yaw: -14, pitch: 0, roll: 0, gain: [1.0, 1.0, 1.0], vignette: 0.25 }),
      takePhoto(w, h, 176, { yaw: 14, pitch: 0, roll: 0, gain: [0.66, 0.66, 0.66], vignette: 0.25 }),
    ];
    const { bounds, gains, geometry, seams, sources } = joinPhotos(photos, w, h, 240);
    expect(gains[0]!.vignette ?? 0).toBeGreaterThan(0.20);
    expect(gains[0]!.vignette ?? 0).toBeLessThan(0.30);
    const out = new Uint8Array(bounds.cropW * bounds.cropH * 4);
    renderPanoramaRegion(out, geometry, seams, gains, sources, {
      outWidth: bounds.cropW,
      outHeight: bounds.cropH,
      tileX: 0,
      tileY: 0,
      tileW: bounds.cropW,
      tileH: bounds.cropH,
      panOriginX: bounds.minX + bounds.cropX,
      panOriginY: bounds.minY + bounds.cropY,
      fullUnitsPerOutPx: 1,
      horizonTiltDeg: 0,
      pyramidLevels: 5,
      bicubic: true,
    });
    // Measure average luma step across the center seam column (within 4 px left vs right).
    const midX = Math.floor(bounds.cropW * 0.5);
    let leftSum = 0;
    let rightSum = 0;
    let n = 0;
    for (let y = 16; y < bounds.cropH - 16; y += 1) {
      const pL = (y * bounds.cropW + midX - 4) * 4;
      const pR = (y * bounds.cropW + midX + 4) * 4;
      leftSum += 0.299 * out[pL]! + 0.587 * out[pL + 1]! + 0.114 * out[pL + 2]!;
      rightSum += 0.299 * out[pR]! + 0.587 * out[pR + 1]! + 0.114 * out[pR + 2]!;
      n += 1;
    }
    expect(Math.abs(leftSum - rightSum) / Math.max(1, n)).toBeLessThan(4.5);

    // Narrow seam lobe between coarse 7x7 grid points must NOT be skipped by solo-owner bypass.
    const lobeW = 64;
    const lobeH = 64;
    const red = new Uint8Array(lobeW * lobeH * 4);
    const blue = new Uint8Array(lobeW * lobeH * 4);
    for (let i = 0; i < lobeW * lobeH; i += 1) {
      red.set([200, 40, 40, 255], i * 4);
      blue.set([40, 60, 220, 255], i * 4);
    }
    const idR = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
    const lobeGeom: SolvedPanoramaGeometry = {
      ok: true,
      orderedIndices: [0, 1],
      excludedIndices: [],
      projection: 'planar',
      outputFocalFullPx: 100,
      cameras: [
        { shotIndex: 0, fullWidth: lobeW, fullHeight: lobeH, R: idR, Rt: idR, focalFullPx: 100, k1: 0, planarBackH: null },
        { shotIndex: 1, fullWidth: lobeW, fullHeight: lobeH, R: idR, Rt: idR, focalFullPx: 100, k1: 0, planarBackH: null },
      ],
    };
    const labels = new Uint8Array(lobeW * lobeH).fill(0);
    // Single narrow 4x4 lobe of camera 1 tucked strictly between 7x7 sample nodes (~x=26..29, y=26..29).
    for (let y = 26; y < 30; y += 1) for (let x = 26; x < 30; x += 1) labels[y * lobeW + x] = 1;
    const lobeOut = new Uint8Array(lobeW * lobeH * 4);
    renderPanoramaRegion(
      lobeOut,
      lobeGeom,
      { width: lobeW, height: lobeH, minX: -lobeW * 0.5, minY: -lobeH * 0.5, spanX: lobeW, spanY: lobeH, labels },
      [{ r: 1, g: 1, b: 1 }, { r: 1, g: 1, b: 1 }],
      [
        { data: red, width: lobeW, height: lobeH, originX: 0, originY: 0, scaleX: 1, scaleY: 1 },
        { data: blue, width: lobeW, height: lobeH, originX: 0, originY: 0, scaleX: 1, scaleY: 1 },
      ],
      {
        outWidth: lobeW,
        outHeight: lobeH,
        tileX: 0,
        tileY: 0,
        tileW: lobeW,
        tileH: lobeH,
        panOriginX: -lobeW * 0.5,
        panOriginY: -lobeH * 0.5,
        fullUnitsPerOutPx: 1,
        horizonTiltDeg: 0,
        pyramidLevels: 3,
        bicubic: false,
      },
    );
    // Solo-bypass would keep camera 0's blue = 40; Laplacian blending blends camera 1's 220 lobe well above 80.
    const centerBlue = lobeOut[(28 * lobeW + 28) * 4 + 2]!;
    expect(centerBlue).toBeGreaterThan(80);
  });

  it('rejects vertically-shaded blank walls in dense fallback and rolls cylindrical panoramas in 3D without bending verticals', async () => {
    // 1. Two non-overlapping blank walls sharing only a vertical lighting gradient must NOT false-match in dense fallback.
    const w = 180;
    const h = 120;
    const makeBlankWall = (seed: number) => {
      const out = new Uint8Array(w * h * 4);
      let st = seed | 0;
      for (let y = 0; y < h; y += 1) {
        const base = 170 - (y / h) * 70;
        for (let x = 0; x < w; x += 1) {
          st = (Math.imul(st, 1664525) + 1013904223) | 0;
          const n = (((st >>> 16) & 255) / 255 - 0.5) * 6;
          const v = Math.max(20, Math.min(235, Math.round(base + n)));
          const p = (y * w + x) * 4;
          out[p] = v; out[p + 1] = v; out[p + 2] = v; out[p + 3] = 255;
        }
      }
      return out;
    };
    const wallA = makeBlankWall(101);
    const wallB = makeBlankWall(909);
    const gA = rgbaToLuminance(wallA, w, h);
    const gB = rgbaToLuminance(wallB, w, h);
    const fA = extractPanoramaFeatures(gA, wallA, 200);
    const fB = extractPanoramaFeatures(gB, wallB, 200);
    expect(matchPairDenseFallback(0, 1, fA, fB, gA, gB, 1.0, 1.0).matched).toBe(false);

    // 2. Cylindrical 3D horizon tilt (`horizonTiltDeg = +2.5`) matches an exact 3D R_z(+2.5) camera roll pixel-for-pixel.
    const pw = 160;
    const ph = 100;
    const photos = [
      takePhoto(pw, ph, 130, { yaw: -22, pitch: 0, roll: -2.5, gain: [1, 1, 1] }),
      takePhoto(pw, ph, 130, { yaw: 0, pitch: 0, roll: -2.5, gain: [1, 1, 1] }),
      takePhoto(pw, ph, 130, { yaw: 22, pitch: 0, roll: -2.5, gain: [1, 1, 1] }),
    ];
    const { gains, geometry, seams, sources } = joinPhotos(photos, pw, ph, 240);
    expect(geometry.projection).toBe('cylindrical');
    const tiltedBounds = computePanoramaBounds(geometry, 2.5);
    const outViaTilt = new Uint8Array(tiltedBounds.cropW * tiltedBounds.cropH * 4);
    renderPanoramaRegion(outViaTilt, geometry, seams, gains, sources, {
      outWidth: tiltedBounds.cropW,
      outHeight: tiltedBounds.cropH,
      tileX: 0,
      tileY: 0,
      tileW: tiltedBounds.cropW,
      tileH: tiltedBounds.cropH,
      panOriginX: tiltedBounds.minX + tiltedBounds.cropX,
      panOriginY: tiltedBounds.minY + tiltedBounds.cropY,
      fullUnitsPerOutPx: 1,
      horizonTiltDeg: 2.5,
      pyramidLevels: 4,
      bicubic: true,
    });
    const Rz = rodrigues(0, 0, (2.5 * Math.PI) / 180);
    const mul = (A: readonly number[], B: readonly number[]) => [
      A[0]! * B[0]! + A[1]! * B[3]! + A[2]! * B[6]!, A[0]! * B[1]! + A[1]! * B[4]! + A[2]! * B[7]!, A[0]! * B[2]! + A[1]! * B[5]! + A[2]! * B[8]!,
      A[3]! * B[0]! + A[4]! * B[3]! + A[5]! * B[6]!, A[3]! * B[1]! + A[4]! * B[4]! + A[5]! * B[7]!, A[3]! * B[2]! + A[4]! * B[5]! + A[5]! * B[8]!,
      A[6]! * B[0]! + A[7]! * B[3]! + A[8]! * B[6]!, A[6]! * B[1]! + A[7]! * B[4]! + A[8]! * B[7]!, A[6]! * B[2]! + A[7]! * B[5]! + A[8]! * B[8]!,
    ] as const;
    const rolledGeom: SolvedPanoramaGeometry = {
      ...geometry,
      cameras: geometry.cameras.map((c) => {
        const R = mul(Rz, c.R);
        return { ...c, R, Rt: [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]] as const };
      }),
    };
    const rolledBounds = computePanoramaBounds(rolledGeom, 0);
    expect(Math.abs(rolledBounds.cropW - tiltedBounds.cropW)).toBeLessThanOrEqual(2);
    expect(Math.abs(rolledBounds.cropH - tiltedBounds.cropH)).toBeLessThanOrEqual(2);
    // Map the exact same 3D seam surface at output pixel resolution so both renders share identical seam ownership.
    const rw = tiltedBounds.cropW;
    const rh = tiltedBounds.cropH;
    const ox0 = tiltedBounds.minX + tiltedBounds.cropX;
    const oy0 = tiltedBounds.minY + tiltedBounds.cropY;
    const rolledLabels = new Uint8Array(rw * rh);
    const cosT = Math.cos((2.5 * Math.PI) / 180);
    const sinT = Math.sin((2.5 * Math.PI) / 180);
    const outF = geometry.outputFocalFullPx;
    for (let sy = 0; sy < rh; sy += 1) {
      const yt = (oy0 + sy + 0.5) / outF;
      for (let sx = 0; sx < rw; sx += 1) {
        const th = (ox0 + sx + 0.5) / outF;
        const s = Math.sin(th);
        const c = Math.cos(th);
        const wx = cosT * s + sinT * yt;
        const wy = -sinT * s + cosT * yt;
        const rx = Math.atan2(wx, c) * outF;
        const ry = (wy / Math.max(1e-6, Math.hypot(wx, c))) * outF;
        const gx = Math.max(0, Math.min(seams.width - 1, Math.floor(((rx - seams.minX) / seams.spanX) * seams.width)));
        const gy = Math.max(0, Math.min(seams.height - 1, Math.floor(((ry - seams.minY) / seams.spanY) * seams.height)));
        rolledLabels[sy * rw + sx] = seams.labels[gy * seams.width + gx]!;
      }
    }
    const rolledSeams = {
      width: rw,
      height: rh,
      minX: ox0,
      minY: oy0,
      spanX: rw,
      spanY: rh,
      labels: rolledLabels,
    };
    const outViaRoll = new Uint8Array(tiltedBounds.cropW * tiltedBounds.cropH * 4);
    renderPanoramaRegion(outViaRoll, rolledGeom, rolledSeams, gains, sources, {
      outWidth: tiltedBounds.cropW,
      outHeight: tiltedBounds.cropH,
      tileX: 0,
      tileY: 0,
      tileW: tiltedBounds.cropW,
      tileH: tiltedBounds.cropH,
      panOriginX: tiltedBounds.minX + tiltedBounds.cropX,
      panOriginY: tiltedBounds.minY + tiltedBounds.cropY,
      fullUnitsPerOutPx: 1,
      horizonTiltDeg: 0,
      pyramidLevels: 4,
      bicubic: true,
    });
    let sumAbsDiff = 0;
    let maxDiff = 0;
    let nonZero = 0;
    const nPx = tiltedBounds.cropW * tiltedBounds.cropH;
    for (let i = 0; i < nPx; i += 1) {
      const p = i * 4;
      if (outViaTilt[p]! > 10 || outViaTilt[p + 1]! > 10 || outViaTilt[p + 2]! > 10) nonZero += 1;
      for (let ch = 0; ch < 3; ch += 1) {
        const d = Math.abs(outViaTilt[p + ch]! - outViaRoll[p + ch]!);
        sumAbsDiff += d;
        if (d > maxDiff) maxDiff = d;
      }
    }
    expect(nonZero).toBeGreaterThan(nPx * 0.9);
    expect(sumAbsDiff / (nPx * 3)).toBeLessThan(0.5);
    expect(maxDiff).toBeLessThanOrEqual(3);

    // 3. Auto-straighten keeps dead-level architectural scenes at 0 deg even with receding baseboards, curbs, or shelves.
    const aw = 420;
    const ah = 240;
    const drawScene = (draw: (line: (x0: number, y0: number, x1: number, y1: number, thick: number, v: number) => void) => void) => {
      const rgba = new Uint8Array(aw * ah * 4);
      for (let i = 0; i < aw * ah; i += 1) {
        const p = i * 4;
        rgba[p] = 200; rgba[p + 1] = 200; rgba[p + 2] = 200; rgba[p + 3] = 255;
      }
      const line = (x0: number, y0: number, x1: number, y1: number, thick: number, v: number) => {
        const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
        for (let s = 0; s <= steps; s += 1) {
          const t = s / Math.max(1, steps);
          const cx = Math.round(x0 + (x1 - x0) * t);
          const cy = Math.round(y0 + (y1 - y0) * t);
          for (let dy = -thick; dy <= thick; dy += 1) {
            for (let dx = -thick; dx <= thick; dx += 1) {
              const x = cx + dx;
              const y = cy + dy;
              if (x < 0 || y < 0 || x >= aw || y >= ah) continue;
              const p = (y * aw + x) * 4;
              rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v;
            }
          }
        }
      };
      draw(line);
      return rgba;
    };
    const degRad = Math.PI / 180;
    const levelRoom = drawScene((line) => {
      for (const x of [45, 120, 210, 300, 375]) line(x, 8, x, 232, 3, 40);
      const dy = Math.tan(2.6 * degRad) * aw;
      line(0, 195 - dy * 0.5, aw - 1, 195 + dy * 0.5, 3, 30);
    });
    const levelStreet = drawScene((line) => {
      for (const x of [40, 88, 332, 380]) line(x, 16, x, 168, 3, 40);
      const dy = Math.tan(2.6 * degRad) * aw;
      line(0, 190 - dy * 0.5, aw - 1, 190 + dy * 0.5, 3, 30);
    });
    const levelDoorframes = drawScene((line) => {
      for (const x of [90, 330]) line(x, 30, x, 210, 3, 40);
      const dy = Math.tan(2.8 * degRad) * 300;
      for (const y of [16, 28, 218]) line(60, y - dy * 0.5, 360, y + dy * 0.5, 2, 30);
    });
    const signal = new AbortController().signal;
    for (const scene of [levelRoom, levelStreet, levelDoorframes]) {
      expect(await computePanoramaAutoTiltDegAsync(scene, aw, ah, 'sure', signal)).toBe(0);
      expect(await computePanoramaAutoTiltDegAsync(scene, aw, ah, 'full', signal)).toBe(0);
    }

    // 4. Vertical flat-wall stacks order shots top-to-bottom regardless of input order and mark `isVertical`.
    const vw = 120;
    const vh = 100;
    const wallW = 140;
    const wallH = 260;
    const wall = new Uint8Array(wallW * wallH * 4);
    for (let y = 0; y < wallH; y += 1) {
      for (let x = 0; x < wallW; x += 1) {
        const i = (y * wallW + x) * 4;
        const v = Math.max(0, Math.min(255, Math.round(
          128 + 55 * Math.sin(x * 0.23 + y * 0.09) + 45 * Math.cos(y * 0.19 - x * 0.11)
          + 30 * Math.sin((x * 0.37) * Math.cos(y * 0.07)) + ((x * 37 + y * 91) % 29),
        )));
        wall[i] = v;
        wall[i + 1] = Math.max(0, Math.min(255, v - 10 + (y % 20)));
        wall[i + 2] = Math.max(0, Math.min(255, v + 10 - (x % 20)));
        wall[i + 3] = 255;
      }
    }
    const cropWall = (y0: number) => {
      const buf = new Uint8Array(vw * vh * 4);
      for (let y = 0; y < vh; y += 1) {
        const srcOff = ((y0 + y) * wallW + 10) * 4;
        buf.set(wall.subarray(srcOff, srcOff + vw * 4), y * vw * 4);
      }
      return buf;
    };
    // Feed in scrambled order: [bottom, top, middle]
    const vShots = [cropWall(120), cropWall(0), cropWall(60)];
    const { geometry: vGeom } = joinPhotos(vShots, vw, vh, 240);
    expect(vGeom.isVertical).toBe(true);
    expect(vGeom.orderedIndices).toEqual([1, 2, 0]);
  });

  it('round-trips Panini and multi-row vertical Panini, keeps horizon and verticals straight, matches tiled rendering, and chooses Panini for wide straight walls', () => {
    const cases: readonly { readonly proj: 'planar' | 'cylindrical' | 'panini'; readonly params: PanoramaProjectionParams }[] = [
      { proj: 'planar', params: { d: 0, sy: 0, dv: 0 } },
      { proj: 'cylindrical', params: { d: Infinity, sy: 0, dv: 0 } },
      { proj: 'panini', params: { d: 0, sy: 0, dv: 1.0 } },
      { proj: 'panini', params: { d: 1.0, sy: 0, dv: 0 } },
      { proj: 'panini', params: { d: 0.75, sy: 0.7, dv: 0 } },
      { proj: 'panini', params: { d: 1.3, sy: 0, dv: 1.4 } },
    ];
    expect(projectionKindForParams({ d: 0, sy: 0, dv: 0 })).toBe('planar');
    expect(projectionKindForParams({ d: 0, sy: 0, dv: 1.0 })).toBe('panini');
    expect(projectionKindForParams({ d: Infinity, sy: 0, dv: 0 })).toBe('cylindrical');
    // 2D corner vertical stretch catches S_y(cos thM) * v'(phM) on wide tall frames (pan(1,0.08,0) at 120x51.5 deg).
    const cornerSt = measureProjectionStretch(-60 * Math.PI / 180, 60 * Math.PI / 180, -25.75 * Math.PI / 180, 25.75 * Math.PI / 180, { d: 1.0, sy: 0.08, dv: 0 });
    expect(cornerSt.maxAny).toBeGreaterThan(1.55);
    for (const { proj, params } of cases) {
      // Horizon stays at Y = 0 and upright lines stay at constant X across all elevations.
      for (const th of [-0.7, -0.3, 0, 0.3, 0.7]) {
        const horiz = projectWorldRayToPanorama(Math.sin(th), 0, Math.cos(th), proj, 1000, params)!;
        expect(Math.abs(horiz.Y)).toBeLessThan(1e-9);
        for (const ph of [-0.35, 0.25]) {
          const ray: [number, number, number] = [Math.cos(ph) * Math.sin(th), Math.sin(ph), Math.cos(ph) * Math.cos(th)];
          const pt = projectWorldRayToPanorama(ray[0], ray[1], ray[2], proj, 1000, params)!;
          expect(Math.abs(pt.X - horiz.X)).toBeLessThan(1e-6);
          const back = unprojectPanoramaToWorldRay(pt.X, pt.Y, proj, 1000, params)!;
          const bLen = Math.hypot(back[0], back[1], back[2]);
          expect(Math.hypot(back[0] / bLen - ray[0], back[1] / bLen - ray[1], back[2] / bLen - ray[2])).toBeLessThan(1e-6);
        }
      }
    }

    // Wide 80-deg flat architectural wall with crisp horizontal bars -> chooser picks stretch-safe Panini (bow << cylindrical).
    const w = 320;
    const h = 220;
    const f = 320;
    const rad = Math.PI / 180;
    const renderWallShot = (yawDeg: number) => {
      const R = rodrigues(0, yawDeg * rad, 0);
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = (x + 0.5 - w * 0.5) / f;
          const dy = (y + 0.5 - h * 0.5) / f;
          const wx = R[0] * dx + R[1] * dy + R[2];
          const wy = R[3] * dx + R[4] * dy + R[5];
          const wz = R[6] * dx + R[7] * dy + R[8];
          const px = wx / wz;
          const py = wy / wz;
          const bar = Math.abs(py + 0.24) < 0.035 || Math.abs(py - 0.24) < 0.035 ? 235 : 55;
          const col = Math.abs(((px * 6) % 1 + 1) % 1 - 0.5) < 0.08 ? 30 : 0;
          const v = Math.max(15, Math.min(245, bar + col));
          const p = (y * w + x) * 4;
          out[p] = v; out[p + 1] = v; out[p + 2] = v; out[p + 3] = 255;
        }
      }
      return out;
    };
    const yaws = [-26, 0, 26];
    const shots = yaws.map(renderWallShot);
    const grays = shots.map((s) => rgbaToLuminance(s, w, h));
    const cams = yaws.map((yaw, i) => {
      const R = rodrigues(0, yaw * rad, 0);
      return {
        shotIndex: i, fullWidth: w, fullHeight: h, R,
        Rt: [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]] as const,
        focalFullPx: f, k1: 0, planarBackH: null,
      };
    });
    const baseGeom: SolvedPanoramaGeometry = {
      ok: true, orderedIndices: [0, 1, 2], excludedIndices: [], projection: 'cylindrical',
      cameras: cams, outputFocalFullPx: f,
    };
    const chosen = choosePanoramaProjection(baseGeom, grays);
    expect(chosen.projection).toBe('panini');
    expect(chosen.projectionParams).toBeDefined();
    const st = measureProjectionStretch(-45 * rad, 45 * rad, -18 * rad, 18 * rad, chosen.projectionParams!);
    expect(st.maxAny).toBeLessThanOrEqual(4 / 3 + 1e-6);

    // Small 300px wide flat-wall photos still pick Panini despite coarser pixel quantization (while cylindrical stays cylindrical).
    const sw = 200;
    const sh = 300;
    const sf = 200;
    const smallWall = yaws.map((yaw) => {
      const R = rodrigues(0, yaw * rad, 0);
      const out = new Uint8Array(sw * sh * 4);
      for (let y = 0; y < sh; y += 1) {
        for (let x = 0; x < sw; x += 1) {
          const dx = (x + 0.5 - sw * 0.5) / sf;
          const dy = (y + 0.5 - sh * 0.5) / sf;
          const wz = R[6] * dx + R[8];
          const py = dy / wz;
          const bar = Math.abs(py + 0.28) < 0.035 || Math.abs(py - 0.28) < 0.035 ? 235 : 55;
          const p = (y * sw + x) * 4;
          out[p] = bar; out[p + 1] = bar; out[p + 2] = bar; out[p + 3] = 255;
        }
      }
      return out;
    });
    const smallCams = yaws.map((yaw, i) => {
      const R = rodrigues(0, yaw * rad, 0);
      return { shotIndex: i, fullWidth: sw, fullHeight: sh, R, Rt: [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]] as const, focalFullPx: sf, k1: 0, planarBackH: null };
    });
    const smallBase: SolvedPanoramaGeometry = { ok: true, orderedIndices: [0, 1, 2], excludedIndices: [], projection: 'cylindrical', cameras: smallCams, outputFocalFullPx: sf };
    expect(choosePanoramaProjection(smallBase, smallWall.map((s) => rgbaToLuminance(s, sw, sh))).projection).toBe('panini');
    const smallCyl = yaws.map((yaw) => {
      const R = rodrigues(0, yaw * rad, 0);
      const out = new Uint8Array(sw * sh * 4);
      for (let y = 0; y < sh; y += 1) {
        for (let x = 0; x < sw; x += 1) {
          const dx = (x + 0.5 - sw * 0.5) / sf;
          const dy = (y + 0.5 - sh * 0.5) / sf;
          const wx = R[0] * dx + R[2];
          const wz = R[6] * dx + R[8];
          const ys = dy / Math.hypot(wx, wz);
          const bar = Math.abs(ys + 0.28) < 0.035 || Math.abs(ys - 0.28) < 0.035 ? 235 : 55;
          const p = (y * sw + x) * 4;
          out[p] = bar; out[p + 1] = bar; out[p + 2] = bar; out[p + 3] = 255;
        }
      }
      return out;
    });
    expect(choosePanoramaProjection(smallBase, smallCyl.map((s) => rgbaToLuminance(s, sw, sh))).projection).toBe('cylindrical');

    // Cylindrical-world scenes (single-row and 2x2 multi-row) must stay cylindrical and never false-switch to Panini.
    const renderCylShot = (yawDeg: number, pitchDeg: number) => {
      const R = rodrigues(0, yawDeg * rad, 0);
      const Rp = rodrigues(pitchDeg * rad, 0, 0);
      const M: readonly [number, number, number, number, number, number, number, number, number] = [
        R[0] * Rp[0] + R[1] * Rp[3] + R[2] * Rp[6], R[0] * Rp[1] + R[1] * Rp[4] + R[2] * Rp[7], R[0] * Rp[2] + R[1] * Rp[5] + R[2] * Rp[8],
        R[3] * Rp[0] + R[4] * Rp[3] + R[5] * Rp[6], R[3] * Rp[1] + R[4] * Rp[4] + R[5] * Rp[7], R[3] * Rp[2] + R[4] * Rp[5] + R[5] * Rp[8],
        R[6] * Rp[0] + R[7] * Rp[3] + R[8] * Rp[6], R[6] * Rp[1] + R[7] * Rp[4] + R[8] * Rp[7], R[6] * Rp[2] + R[7] * Rp[5] + R[8] * Rp[8],
      ];
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = (x + 0.5 - w * 0.5) / f;
          const dy = (y + 0.5 - h * 0.5) / f;
          const wx = M[0] * dx + M[1] * dy + M[2];
          const wy = M[3] * dx + M[4] * dy + M[5];
          const wz = M[6] * dx + M[7] * dy + M[8];
          const ys = wy / Math.hypot(wx, wz);
          const bar = Math.abs(ys + 0.24) < 0.035 || Math.abs(ys - 0.24) < 0.035 ? 235 : 55;
          const p = (y * w + x) * 4;
          out[p] = bar; out[p + 1] = bar; out[p + 2] = bar; out[p + 3] = 255;
        }
      }
      return { rgba: out, R: M };
    };
    const cylShots = yaws.map((yaw) => renderCylShot(yaw, 0));
    const cylGeom = choosePanoramaProjection(baseGeom, cylShots.map((s) => rgbaToLuminance(s.rgba, w, h)));
    expect(cylGeom.projection).toBe('cylindrical');
    const gridPos: readonly (readonly [number, number])[] = [[-22, -16], [22, -16], [-22, 16], [22, 16]];
    const mrShots = gridPos.map(([yaw, pitch]) => renderCylShot(yaw, pitch));
    const mrCams = mrShots.map((s, i) => ({
      shotIndex: i, fullWidth: w, fullHeight: h, R: s.R,
      Rt: [s.R[0], s.R[3], s.R[6], s.R[1], s.R[4], s.R[7], s.R[2], s.R[5], s.R[8]] as const,
      focalFullPx: f, k1: 0, planarBackH: null,
    }));
    const mrGeom = choosePanoramaProjection(
      { ok: true, orderedIndices: [0, 1, 2, 3], excludedIndices: [], projection: 'cylindrical', cameras: mrCams, outputFocalFullPx: f },
      mrShots.map((s) => rgbaToLuminance(s.rgba, w, h)),
    );
    expect(mrGeom.projection).toBe('cylindrical');

    // Manual placement preserves stretch-safe Panini and reverts to cylindrical if widened past the stretch cap.
    const comfyPanini: SolvedPanoramaGeometry = { ...chosen, projection: 'panini', projectionParams: { d: 2.35, sy: 0, dv: 1.4 } };
    const manualSmall = placeManualPanoramaShot(comfyPanini, 3, { fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: f }, 'right', 0.85, 0);
    expect(preservePanoramaProjectionIfSafe(comfyPanini, manualSmall).projection).toBe('panini');
    const tightPanini: SolvedPanoramaGeometry = { ...chosen, projection: 'panini', projectionParams: { d: 0.5, sy: 1, dv: 0 } };
    const manualWide = placeManualPanoramaShot(tightPanini, 3, { fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: f }, 'right', 0.05, 0);
    expect(preservePanoramaProjectionIfSafe(tightPanini, manualWide).projection).toBe('cylindrical');

    // `{ d: 0, sy: 0, dv: 1.0 }` renders through `sourcePointToPanorama`, `panoramaPointToSource`, and `renderPanoramaRegion` without discarding `dv`.
    const dvOnlyParams: PanoramaProjectionParams = { d: 0, sy: 0, dv: 1.0 };
    const dvPt = sourcePointToPanorama(cams[1]!, 'panini', f, w * 0.5, h * 0.1, 1, 0, dvOnlyParams)!;
    const purePlanarPt = sourcePointToPanorama(cams[1]!, 'planar', f, w * 0.5, h * 0.1, 1, 0, { d: 0, sy: 0, dv: 0 })!;
    expect(Math.abs(dvPt.Y)).toBeLessThan(Math.abs(purePlanarPt.Y) - 1);
    const dvBack = panoramaPointToSource(cams[1]!, 'panini', f, dvPt.X, dvPt.Y, 1, 0, dvOnlyParams)!;
    expect(Math.hypot(dvBack.u - w * 0.5, dvBack.v - h * 0.1)).toBeLessThan(1e-4);

    // Tiled vs whole render parity under tilted vertical-Panini (`d = 0, dv = 1` and `d = 1, sy = 0.4, dv = 1`).
    for (const pCase of [dvOnlyParams, { d: 1.0, sy: 0.4, dv: 1.0 } as const]) {
      const panGeom: SolvedPanoramaGeometry = { ...baseGeom, projection: projectionKindForParams(pCase), projectionParams: pCase };
      const bounds = computePanoramaBounds(panGeom, 2.2);
      const sources = cams.map((c): RgbaSourceImage => ({ data: shots[c.shotIndex]!, width: w, height: h, originX: 0, originY: 0, scaleX: 1, scaleY: 1 }));
      const gains = cams.map(() => ({ r: 1, g: 1, b: 1 }));
      const seams = computePanoramaSeamMap(panGeom, computePanoramaBounds(panGeom, 0), sources, gains);
      const whole = new Uint8Array(bounds.cropW * bounds.cropH * 4);
      const spec = {
        outWidth: bounds.cropW, outHeight: bounds.cropH, panOriginX: bounds.minX + bounds.cropX, panOriginY: bounds.minY + bounds.cropY,
        fullUnitsPerOutPx: 1, horizonTiltDeg: 2.2, pyramidLevels: 4, bicubic: true,
      };
      renderPanoramaRegion(whole, panGeom, seams, gains, sources, { ...spec, tileX: 0, tileY: 0, tileW: bounds.cropW, tileH: bounds.cropH });
      const tiled = new Uint8Array(bounds.cropW * bounds.cropH * 4);
      const tileStep = 96;
      for (let tx = 0; tx < bounds.cropW; tx += tileStep) {
        for (let ty = 0; ty < bounds.cropH; ty += tileStep) {
          const tw = Math.min(tileStep, bounds.cropW - tx);
          const th = Math.min(tileStep, bounds.cropH - ty);
          const tile = new Uint8Array(tw * th * 4);
          renderPanoramaRegion(tile, panGeom, seams, gains, sources, { ...spec, tileX: tx, tileY: ty, tileW: tw, tileH: th, dstIsTileLocal: true });
          for (let y = 0; y < th; y += 1) tiled.set(tile.subarray(y * tw * 4, (y + 1) * tw * 4), ((ty + y) * bounds.cropW + tx) * 4);
        }
      }
      let maxDiff = 0;
      for (let i = 0; i < whole.length; i += 4) {
        for (let c = 0; c < 3; c += 1) maxDiff = Math.max(maxDiff, Math.abs(whole[i + c]! - tiled[i + c]!));
      }
      expect(maxDiff).toBeLessThanOrEqual(3);
    }
  });
});
