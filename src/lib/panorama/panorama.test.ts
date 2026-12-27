import { describe, expect, it } from 'vitest';

import { createBitmapPixelReader, type PixelReadSurface } from './bitmapPixelReader';
import {
  computeGlobalColorGains,
  computePanoramaSeamMap,
  createPanoramaBlendScratch,
  renderPanoramaRegion,
  sourceBoundsForPanoramaTile,
  type RgbaSourceImage,
} from './panoramaBlend';
import { extractPanoramaFeatures, matchFeaturePair, rgbaToLuminance } from './panoramaFeatures';
import { computePanoramaBounds, rodrigues, solvePanoramaGeometry, type SolvedPanoramaGeometry } from './panoramaGeometry';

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
    const w = 280;
    const h = 200;
    const right = takePhoto(w, h, 310, { yaw: 18, pitch: 0.5, roll: 0.5, gain: [1.05, 1.05, 1.08] });
    // The same person stands in the part that the left and the middle photo share, a step further on.
    const left = takePhoto(w, h, 310, { yaw: -18, pitch: 0.5, roll: 1, gain: [1, 1, 1], walker: { x: 167, y: 105 } });
    const middle = takePhoto(w, h, 310, { yaw: 0, pitch: -0.5, roll: -0.5, gain: [0.78, 0.68, 0.58], walker: { x: 91, y: 105 } });
    const { bounds, gains, geometry, seams, sources } = joinPhotos([right, photoOfSomethingElse(w, h), left, middle], w, h, 480);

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
    const w = 180;
    const h = 130;
    const photos = [
      takePhoto(w, h, 200, { yaw: -21, pitch: 0.8, roll: -1, gain: [0.95, 1, 1.04] }),
      takePhoto(w, h, 200, { yaw: -7, pitch: -0.6, roll: 0.9, gain: [1.05, 1, 0.96] }),
      takePhoto(w, h, 200, { yaw: 7, pitch: 0.5, roll: -0.7, gain: [0.96, 1, 1.03] }),
      takePhoto(w, h, 200, { yaw: 21, pitch: -0.9, roll: 1.1, gain: [1.04, 1, 0.97] }),
    ];
    const { bounds: level, gains, geometry, seams, sources } = joinPhotos(photos, w, h, 360);
    const tileSize = 96;
    const pad = 80;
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
});
