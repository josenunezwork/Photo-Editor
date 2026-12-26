import { describe, expect, it } from 'vitest';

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
  /** Where a person in red stands in this photo. */
  readonly walker?: { readonly x: number; readonly y: number };
}

function takePhoto(w: number, h: number, focalPx: number, { gain, pitch, roll, walker, yaw }: Shot): Uint8Array {
  const rad = Math.PI / 180;
  const R = rodrigues(0, yaw * rad, 0);
  const Rp = rodrigues(pitch * rad, 0, roll * rad);
  const turn = (row: number, x: number, y: number) => {
    const at = (col: number) => R[row * 3]! * Rp[col]! + R[row * 3 + 1]! * Rp[3 + col]! + R[row * 3 + 2]! * Rp[6 + col]!;
    return at(0) * x + at(1) * y + at(2);
  };
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = (x - w * 0.5) / focalPx;
      const dy = (y - h * 0.5) / focalPx;
      const wx = turn(0, dx, dy);
      const wz = turn(2, dx, dy);
      const color = walker && Math.abs(x - walker.x) <= 10 && Math.abs(y - walker.y) <= 28
        ? [0.95, 0.03, 0.02]
        : sceneAt(Math.atan2(wx, wz), turn(1, dx, dy) / Math.hypot(wx, wz));
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) out[p + c] = Math.round(Math.min(1, color[c]! * gain[c]!) ** (1 / 2.2) * 255);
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
  const dims = photos.map((_, index) => ({
    index, name: `${index.toString()}.jpg`, fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null,
  }));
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
});
