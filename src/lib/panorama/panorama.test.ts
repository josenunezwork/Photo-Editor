import { describe, expect, it } from 'vitest';

import { parseExifFocalLength } from './exifFocalLength';
import {
  computeGlobalColorGains,
  computePanoramaSeamMap,
  createPanoramaBlendScratch,
  renderPanoramaRegion,
  sourceBoundsForPanoramaTile,
  type RgbaSourceImage,
} from './panoramaBlend';
import { extractPanoramaFeatures, matchFeaturePair, rgbaToLuminance } from './panoramaFeatures';
import {
  computePanoramaBounds,
  findLargestInscribedRectangle,
  IDENTITY_MAT3,
  panoramaPointToSource,
  rodrigues,
  solvePanoramaGeometry,
  sourcePointToPanorama,
  type CameraModel,
  type ShotDimensions,
} from './panoramaGeometry';

/** Builds a minimal valid JPEG APP1 EXIF header carrying FocalLengthIn35mmFilm. */
function makeExifJpegHeader(focal35mm: number, littleEndian: boolean): Uint8Array {
  const tiff = new Uint8Array(64);
  const view = new DataView(tiff.buffer);
  // Byte order + magic 42 + IFD0 offset 8
  tiff[0] = littleEndian ? 0x49 : 0x4d;
  tiff[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);
  // IFD0 at 8: 1 entry (ExifIFD pointer 0x8769 -> offset 26)
  view.setUint16(8, 1, littleEndian);
  view.setUint16(10, 0x8769, littleEndian);
  view.setUint16(12, 4, littleEndian); // LONG
  view.setUint32(14, 1, littleEndian);
  view.setUint32(18, 26, littleEndian);
  view.setUint32(22, 0, littleEndian);
  // Exif sub-IFD at 26: 1 entry (FocalLengthIn35mmFilm 0xA405 = focal35mm)
  view.setUint16(26, 1, littleEndian);
  view.setUint16(28, 0xa405, littleEndian);
  view.setUint16(30, 3, littleEndian); // SHORT
  view.setUint32(32, 1, littleEndian);
  view.setUint16(36, focal35mm, littleEndian);
  view.setUint32(40, 0, littleEndian);

  const appLen = 2 + 6 + tiff.length;
  const jpeg = new Uint8Array(4 + appLen);
  jpeg[0] = 0xff; jpeg[1] = 0xd8;
  jpeg[2] = 0xff; jpeg[3] = 0xe1;
  jpeg[4] = (appLen >> 8) & 0xff; jpeg[5] = appLen & 0xff;
  jpeg.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);
  jpeg.set(tiff, 12);
  return jpeg;
}

/** Deterministic textured wide scene (hills, buildings, windows, skyline) rendered at any cylindrical `(theta, phi)` ray. */
function sampleSyntheticScene(theta: number, ySlope: number): [number, number, number] {
  const sky = ySlope < -0.05;
  let r = sky ? 0.42 + 0.18 * Math.sin(theta * 3.1) : 0.28 + 0.1 * Math.cos(theta * 2.2);
  let g = sky ? 0.52 + 0.12 * Math.cos(theta * 2.7) : 0.34 + 0.12 * Math.sin(theta * 4.5 + ySlope * 5);
  let b = sky ? 0.68 - 0.12 * ySlope : 0.26 + 0.08 * Math.cos(theta * 5.3 - ySlope * 4);

  // Crisp multi-frequency architectural windows & roof ridges for rich corners everywhere.
  const u = theta * 140;
  const v = ySlope * 140;
  const grid = ((Math.floor(u / 7) + Math.floor(v / 7)) & 1) === 0 ? 0.16 : -0.14;
  const fine = Math.sin(u * 0.85) * Math.cos(v * 0.92) * 0.15 + Math.sin(u * 1.9 + v * 1.3) * 0.12;
  const ridge = Math.abs(ySlope - (0.04 * Math.sin(theta * 5) - 0.06)) < 0.012 ? 0.25 : 0;
  // High-contrast vertical pillar lines every 0.12 rad to make straightness & alignment crisp.
  const pillar = Math.abs(((theta * 100) % 12 + 12) % 12 - 6) < 0.45 && ySlope > -0.18 && ySlope < 0.22 ? -0.22 : 0;

  r = Math.max(0.05, Math.min(0.95, r + grid + fine + ridge + pillar));
  g = Math.max(0.05, Math.min(0.95, g + grid * 0.85 - fine * 0.5 + ridge + pillar));
  b = Math.max(0.05, Math.min(0.95, b - grid * 0.6 + fine * 0.8 + ridge * 0.7 + pillar));
  return [r, g, b];
}

function renderVirtualCamera(
  w: number,
  h: number,
  focalPx: number,
  yawDeg: number,
  pitchDeg: number,
  rollDeg: number,
  gain: [number, number, number] = [1, 1, 1],
  walkerCenter?: { readonly x: number; readonly y: number },
): Uint8Array {
  const R = rodrigues(0, (yawDeg * Math.PI) / 180, 0);
  const Rp = rodrigues((pitchDeg * Math.PI) / 180, 0, (rollDeg * Math.PI) / 180);
  const M: readonly number[] = [
    R[0] * Rp[0] + R[1] * Rp[3] + R[2] * Rp[6], R[0] * Rp[1] + R[1] * Rp[4] + R[2] * Rp[7], R[0] * Rp[2] + R[1] * Rp[5] + R[2] * Rp[8],
    R[3] * Rp[0] + R[4] * Rp[3] + R[5] * Rp[6], R[3] * Rp[1] + R[4] * Rp[4] + R[5] * Rp[7], R[3] * Rp[2] + R[4] * Rp[5] + R[5] * Rp[8],
    R[6] * Rp[0] + R[7] * Rp[3] + R[8] * Rp[6], R[6] * Rp[1] + R[7] * Rp[4] + R[8] * Rp[7], R[6] * Rp[2] + R[7] * Rp[5] + R[8] * Rp[8],
  ];
  const out = new Uint8Array(w * h * 4);
  const cx = w * 0.5;
  const cy = h * 0.5;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dx = (x - cx) / focalPx;
      const dy = (y - cy) / focalPx;
      const wx = M[0]! * dx + M[1]! * dy + M[2]!;
      const wy = M[3]! * dx + M[4]! * dy + M[5]!;
      const wz = M[6]! * dx + M[7]! * dy + M[8]!;
      const theta = Math.atan2(wx, wz);
      const ySlope = wy / Math.hypot(wx, wz);
      let [r, g, b] = sampleSyntheticScene(theta, ySlope);
      if (walkerCenter) {
        const rx = x - walkerCenter.x;
        const ry = y - walkerCenter.y;
        // Distinct crimson walking person silhouette inside the photo (linear [0.95, 0.03, 0.02] -> sRGB ~[249, 51, 43]).
        if (Math.abs(rx) <= 10 && Math.abs(ry) <= 28) {
          r = 0.95; g = 0.03; b = 0.02;
        }
      }
      const p = (y * w + x) * 4;
      out[p] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, r * gain[0]), 1 / 2.2) * 255)));
      out[p + 1] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, g * gain[1]), 1 / 2.2) * 255)));
      out[p + 2] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, b * gain[2]), 1 / 2.2) * 255)));
      out[p + 3] = 255;
    }
  }
  return out;
}

function makeUnrelatedPhoto(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const v = Math.round(128 + 90 * Math.sin(x * 0.21 + y * 0.37) * Math.cos(y * 0.19));
      out[p] = v;
      out[p + 1] = (255 - v) >> 1;
      out[p + 2] = Math.round(40 + (x / w) * 180);
      out[p + 3] = 255;
    }
  }
  return out;
}

describe('panorama stitching engine', () => {
  it('parses EXIF 35mm-equivalent focal length in little- and big-endian JPEG headers and fails closed on junk', () => {
    const le = parseExifFocalLength(makeExifJpegHeader(36, true), 4000, 3000);
    expect(le).not.toBeNull();
    expect(le!.focal35mm).toBe(36);
    expect(le!.focalPx).toBeCloseTo(4000, 1);

    const be = parseExifFocalLength(makeExifJpegHeader(54, false), 4000, 3000);
    expect(be).not.toBeNull();
    expect(be!.focal35mm).toBe(54);
    expect(be!.focalPx).toBeCloseTo(6000, 1);

    expect(parseExifFocalLength(new Uint8Array([1, 2, 3, 4]), 4000, 3000)).toBeNull();
  });

  it('finds the exact largest inscribed full rectangle inside a curved mask', () => {
    const w = 80;
    const h = 40;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        // Bow-tie pinch at the edges: top/bottom trim 6 px at center, 0 px at corners.
        const distFromMid = Math.abs(x - w * 0.5) / (w * 0.5);
        const top = Math.round(6 * (1 - distFromMid));
        const bot = h - 1 - top;
        if (y >= top && y <= bot) mask[y * w + x] = 1;
      }
    }
    const rect = findLargestInscribedRectangle(mask, w, h);
    expect(rect.w).toBeGreaterThanOrEqual(70);
    expect(rect.h).toBeGreaterThanOrEqual(26);
    // Every pixel inside the chosen rectangle must be covered.
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        expect(mask[y * w + x]).toBe(1);
      }
    }
  });

  it('auto-orders scrambled photos, excludes an unrelated photo, evens out exposure/WB, and avoids ghosting a walker', () => {
    const w = 280;
    const h = 200;
    const f = 310;
    // Scrambled order: [right, distractor, left, center], with center darker & warmer, plus a walking person in the left-center overlap.
    // Left covers [-42°, +6°], center covers [-24°, +24°], right covers [-6°, +42°].
    // Put the walker at yaw -13° in left (x=167) and yaw -9° in center (x=91) — strictly inside the 2-way overlap!
    const left = renderVirtualCamera(w, h, f, -18, 0.5, 1.0, [1, 1, 1], { x: 167, y: 105 });
    const center = renderVirtualCamera(w, h, f, 0, -0.5, -0.5, [0.78, 0.68, 0.58], { x: 91, y: 105 });
    const right = renderVirtualCamera(w, h, f, 18, 0.5, 0.5, [1.05, 1.05, 1.08]);
    const distractor = makeUnrelatedPhoto(w, h);
    const rgbas = [right, distractor, left, center];

    const grays = rgbas.map((r) => rgbaToLuminance(r, w, h));
    const feats = rgbas.map((r, idx) => extractPanoramaFeatures(grays[idx]!, r, 480));
    const pairs = [];
    for (let i = 0; i < rgbas.length; i += 1) {
      for (let j = i + 1; j < rgbas.length; j += 1) {
        pairs.push(matchFeaturePair(i, j, feats[i]!, feats[j]!, grays[i]!, grays[j]!));
      }
    }
    const dims: ShotDimensions[] = rgbas.map((_, idx) => ({
      index: idx,
      name: `shot-${idx.toString()}.jpg`,
      fullWidth: w,
      fullHeight: h,
      workWidth: w,
      workHeight: h,
      exifFocalFullPx: null,
    }));

    const outcome = solvePanoramaGeometry(dims, feats, pairs);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    // Must discover true left-to-right order [2 (left), 3 (center), 0 (right)] and drop distractor index 1.
    expect(outcome.orderedIndices).toEqual([2, 3, 0]);
    expect(outcome.excludedIndices).toEqual([1]);

    const bounds = computePanoramaBounds(outcome, 0);
    const sources: RgbaSourceImage[] = outcome.cameras.map((cam) => ({
      data: rgbas[cam.shotIndex]!,
      width: w,
      height: h,
      originX: 0,
      originY: 0,
      scaleX: 1,
      scaleY: 1,
    }));
    const gains = computeGlobalColorGains(outcome, bounds, sources);
    // Center shot (camera index 1) was darker & redder, so its B gain must lift higher than its R gain.
    expect(gains[1]!.b).toBeGreaterThan(gains[1]!.r * 1.15);

    const seamGrid = computePanoramaSeamMap(outcome, bounds, sources, gains);
    const out = new Uint8Array(bounds.cropW * bounds.cropH * 4);
    renderPanoramaRegion(out, outcome, seamGrid, gains, sources, {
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

    // Count crimson walker pixels in the cropped panorama: one intact person is ~1200 px (21x57), two ghosts would be ~2400 px.
    let redPixels = 0;
    for (let i = 0; i < out.length; i += 4) {
      if (out[i]! > 190 && out[i + 1]! < 95 && out[i + 2]! < 95) redPixels += 1;
    }
    expect(redPixels).toBeGreaterThan(950);
    expect(redPixels).toBeLessThan(1500);
  });

  it('reports a plain failure sentence when photos cannot be joined', () => {
    const w = 240;
    const h = 180;
    const a = renderVirtualCamera(w, h, 300, -45, 0, 0);
    const b = makeUnrelatedPhoto(w, h);
    const grays = [rgbaToLuminance(a, w, h), rgbaToLuminance(b, w, h)];
    const feats = [extractPanoramaFeatures(grays[0]!, a, 320), extractPanoramaFeatures(grays[1]!, b, 320)];
    const pairs = [matchFeaturePair(0, 1, feats[0]!, feats[1]!, grays[0]!, grays[1]!)];
    const dims: ShotDimensions[] = [0, 1].map((idx) => ({
      index: idx, name: `p${idx.toString()}.jpg`, fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null,
    }));
    const outcome = solvePanoramaGeometry(dims, feats, pairs);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('not-same-place');
      expect(outcome.message.length).toBeGreaterThan(15);
    }
  });

  it('never folds far off-axis rays back into a barrel-distorted camera frame', () => {
    const cam: CameraModel = {
      shotIndex: 0,
      fullWidth: 960,
      fullHeight: 720,
      R: IDENTITY_MAT3,
      Rt: IDENTITY_MAT3,
      focalFullPx: 920,
      k1: -0.04,
      planarBackH: null,
    };
    // 72 degrees off-axis is far outside a 55-degree FOV camera; negative k1 must return null, never fold back in.
    const farX = (72 * Math.PI / 180) * 920;
    expect(panoramaPointToSource(cam, 'cylindrical', 920, farX, 0, 1, 0)).toBeNull();
    // Center point remains valid.
    const center = panoramaPointToSource(cam, 'cylindrical', 920, 0, 0, 1, 0);
    expect(center).not.toBeNull();
    expect(center!.u).toBeCloseTo(480, 1);
  });

  it('parses EXIF focal length from TIFF and ISOBMFF (HEIC) byte prefixes', () => {
    const jpeg = makeExifJpegHeader(45, true);
    const tiffOnly = jpeg.subarray(12);
    const fromTiff = parseExifFocalLength(tiffOnly, 4000, 3000);
    expect(fromTiff?.focal35mm).toBe(45);
    expect(fromTiff?.focalPx).toBeCloseTo(5000, 1);

    // Minimal ISOBMFF header (`ftypheic`) followed by an `Exif\0\0` payload.
    const heic = new Uint8Array(24 + 6 + tiffOnly.length);
    heic.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63], 0);
    heic.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 24);
    heic.set(tiffOnly, 30);
    const fromHeic = parseExifFocalLength(heic, 4000, 3000);
    expect(fromHeic?.focal35mm).toBe(45);
    expect(fromHeic?.focalPx).toBeCloseTo(5000, 1);
  });

  it('matches tiled and untiled full-res renders with zero dropped edge pixels (cropped, uncropped, and tilted)', () => {
    const w = 180;
    const h = 130;
    const f = 200;
    const rgbas = [
      renderVirtualCamera(w, h, f, -21, 0.8, -1.0, [0.95, 1.0, 1.04]),
      renderVirtualCamera(w, h, f, -7, -0.6, 0.9, [1.05, 1.0, 0.96]),
      renderVirtualCamera(w, h, f, 7, 0.5, -0.7, [0.96, 1.0, 1.03]),
      renderVirtualCamera(w, h, f, 21, -0.9, 1.1, [1.04, 1.0, 0.97]),
    ];
    const grays = rgbas.map((r) => rgbaToLuminance(r, w, h));
    const feats = rgbas.map((r, idx) => extractPanoramaFeatures(grays[idx]!, r, 360));
    const pairs = [];
    for (let i = 0; i < rgbas.length; i += 1) {
      for (let j = i + 1; j < rgbas.length; j += 1) {
        pairs.push(matchFeaturePair(i, j, feats[i]!, feats[j]!, grays[i]!, grays[j]!));
      }
    }
    const dims: ShotDimensions[] = rgbas.map((_, idx) => ({
      index: idx, name: `c${idx.toString()}.jpg`, fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null,
    }));
    const outcome = solvePanoramaGeometry(dims, feats, pairs);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const fullSources: RgbaSourceImage[] = outcome.cameras.map((cam) => ({
      data: rgbas[cam.shotIndex]!,
      width: w,
      height: h,
      originX: 0,
      originY: 0,
      scaleX: 1,
      scaleY: 1,
    }));
    const untiltedBounds = computePanoramaBounds(outcome, 0);
    const gains = computeGlobalColorGains(outcome, untiltedBounds, fullSources);
    const seamGrid = computePanoramaSeamMap(outcome, untiltedBounds, fullSources, gains);

    const tileSize = 96;
    const tilePad = 80;
    const scratch = createPanoramaBlendScratch();

    for (const cfg of [
      { crop: false, tilt: 0 },
      { crop: false, tilt: 4 },
      { crop: true, tilt: 0 },
    ]) {
      const bounds = cfg.tilt === 0 ? untiltedBounds : computePanoramaBounds(outcome, cfg.tilt);
      const outW = cfg.crop ? bounds.cropW : bounds.uncroppedFullW;
      const outH = cfg.crop ? bounds.cropH : bounds.uncroppedFullH;
      const panOriginX = bounds.minX + (cfg.crop ? bounds.cropX : 0);
      const panOriginY = bounds.minY + (cfg.crop ? bounds.cropY : 0);

      const untiled = new Uint8Array(outW * outH * 4);
      renderPanoramaRegion(untiled, outcome, seamGrid, gains, fullSources, {
        outWidth: outW,
        outHeight: outH,
        tileX: 0,
        tileY: 0,
        tileW: outW,
        tileH: outH,
        panOriginX,
        panOriginY,
        fullUnitsPerOutPx: 1,
        horizonTiltDeg: cfg.tilt,
        pyramidLevels: 5,
        bicubic: true,
      });

      const tiled = new Uint8Array(outW * outH * 4);
      for (let tx = 0; tx < outW; tx += tileSize) {
        const tw = Math.min(tileSize, outW - tx);
        for (let ty = 0; ty < outH; ty += tileSize) {
          const th = Math.min(tileSize, outH - ty);
          const px0 = Math.max(0, tx - tilePad);
          const py0 = Math.max(0, ty - tilePad);
          const px1 = Math.min(outW, tx + tw + tilePad);
          const py1 = Math.min(outH, ty + th + tilePad);
          const tileSources: (RgbaSourceImage | null)[] = outcome.cameras.map((cam) => {
            const sb = sourceBoundsForPanoramaTile(
              cam, outcome, px0, py0, px1 - px0, py1 - py0, panOriginX, panOriginY, 1, cfg.tilt,
            );
            if (!sb) return null;
            const full = rgbas[cam.shotIndex]!;
            const sub = new Uint8Array(sb.w * sb.h * 4);
            for (let row = 0; row < sb.h; row += 1) {
              const sOff = ((sb.y + row) * w + sb.x) * 4;
              sub.set(full.subarray(sOff, sOff + sb.w * 4), row * sb.w * 4);
            }
            return { data: sub, width: sb.w, height: sb.h, originX: sb.x, originY: sb.y, scaleX: 1, scaleY: 1 };
          });
          const local = new Uint8Array(tw * th * 4);
          renderPanoramaRegion(local, outcome, seamGrid, gains, tileSources, {
            outWidth: outW,
            outHeight: outH,
            tileX: tx,
            tileY: ty,
            tileW: tw,
            tileH: th,
            panOriginX,
            panOriginY,
            fullUnitsPerOutPx: 1,
            horizonTiltDeg: cfg.tilt,
            pyramidLevels: 5,
            bicubic: true,
            dstIsTileLocal: true,
            scratch,
          });
          for (let y = 0; y < th; y += 1) {
            tiled.set(local.subarray(y * tw * 4, (y + 1) * tw * 4), ((ty + y) * outW + tx) * 4);
          }
        }
      }

      let alphaMismatches = 0;
      let maxRgbDiff = 0;
      for (let i = 0; i < untiled.length; i += 4) {
        if (untiled[i + 3] !== tiled[i + 3]) {
          alphaMismatches += 1;
        } else if (untiled[i + 3]! > 0) {
          maxRgbDiff = Math.max(
            maxRgbDiff,
            Math.abs(untiled[i]! - tiled[i]!),
            Math.abs(untiled[i + 1]! - tiled[i + 1]!),
            Math.abs(untiled[i + 2]! - tiled[i + 2]!),
          );
        }
      }
      expect(alphaMismatches).toBe(0);
      expect(maxRgbDiff).toBeLessThanOrEqual(3);
    }
  });

  it('keeps 4-shot translated flat walls planar and levels a constant 3-degree roll', () => {
    const w = 240;
    const h = 180;
    const rollRad = (3 * Math.PI) / 180;
    const cosR = Math.cos(rollRad);
    const sinR = Math.sin(rollRad);

    // Render 4 translated views of a flat planar wall with constant 3° camera roll and 35% overlap.
    const renderFlatWallShot = (wallCenterX: number, evScale: number): Uint8Array => {
      const out = new Uint8Array(w * h * 4);
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = x - cx;
          const dy = y - cy;
          const wx = wallCenterX + cosR * dx - sinR * dy;
          const wy = sinR * dx + cosR * dy;
          const [r, g, b] = sampleSyntheticScene(wx / 600, wy / 600);
          const p = (y * w + x) * 4;
          out[p] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, r * evScale), 1 / 2.2) * 255)));
          out[p + 1] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, g * evScale), 1 / 2.2) * 255)));
          out[p + 2] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, b * evScale), 1 / 2.2) * 255)));
          out[p + 3] = 255;
        }
      }
      return out;
    };

    const step = Math.round(w * 0.65); // 35% overlap across 4 shots
    const rgbas = [0, 1, 2, 3].map((k) => renderFlatWallShot((k - 1.5) * step, k % 2 === 0 ? 0.94 : 1.06));
    const grays = rgbas.map((r) => rgbaToLuminance(r, w, h));
    const feats = rgbas.map((r, idx) => extractPanoramaFeatures(grays[idx]!, r, 520));
    const pairs = [];
    for (let i = 0; i < rgbas.length; i += 1) {
      for (let j = i + 1; j < rgbas.length; j += 1) {
        pairs.push(matchFeaturePair(i, j, feats[i]!, feats[j]!, grays[i]!, grays[j]!));
      }
    }
    const dims: ShotDimensions[] = rgbas.map((_, idx) => ({
      index: idx, name: `wall-${idx.toString()}.jpg`, fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null,
    }));
    const outcome = solvePanoramaGeometry(dims, feats, pairs);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.projection).toBe('planar');
    expect(outcome.orderedIndices).toEqual([0, 1, 2, 3]);
    // Verify the shot centers lie nearly horizontal in the leveled panorama (3° roll removed to < 0.6°).
    const first = sourcePointToPanorama(outcome.cameras[0]!, outcome.projection, outcome.outputFocalFullPx, w * 0.5, h * 0.5, 1, 0)!;
    const last = sourcePointToPanorama(outcome.cameras[3]!, outcome.projection, outcome.outputFocalFullPx, w * 0.5, h * 0.5, 1, 0)!;
    const residualTiltDeg = Math.abs((Math.atan2(last.Y - first.Y, last.X - first.X) * 180) / Math.PI);
    expect(residualTiltDeg).toBeLessThan(0.6);
  });

  it('matches a rotated 20% overlap pair cleanly on non-repeating texture', () => {
    const w = 420;
    const h = 280;
    // Build a unique non-repeating multi-scale textured panorama canvas (rich distinct features, not a repeating grid).
    const fullW = 900;
    const fullH = 380;
    const canvas = new Uint8Array(fullW * fullH * 4);
    const hash = (ix: number, iy: number): number => {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const valueNoise = (x: number, y: number, period: number): number => {
      const gx = x / period;
      const gy = y / period;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = hash(x0, y0);
      const b = hash(x0 + 1, y0);
      const c = hash(x0, y0 + 1);
      const d = hash(x0 + 1, y0 + 1);
      return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    };
    for (let y = 0; y < fullH; y += 1) {
      for (let x = 0; x < fullW; x += 1) {
        const n1 = valueNoise(x, y, 28);
        const n2 = valueNoise(x + 137, y + 83, 11);
        const n3 = valueNoise(x + 511, y + 293, 5);
        const p = (y * fullW + x) * 4;
        canvas[p] = Math.round(Math.max(0, Math.min(1, 0.15 + 0.45 * n1 + 0.28 * n2 + 0.16 * n3)) * 255);
        canvas[p + 1] = Math.round(Math.max(0, Math.min(1, 0.18 + 0.35 * n1 + 0.32 * n2 + 0.18 * n3)) * 255);
        canvas[p + 2] = Math.round(Math.max(0, Math.min(1, 0.2 + 0.4 * (1 - n1) + 0.3 * n2 + 0.15 * n3)) * 255);
        canvas[p + 3] = 255;
      }
    }
    const cropView = (cx: number, cy: number, rollDeg: number, gain: number): Uint8Array => {
      const out = new Uint8Array(w * h * 4);
      const rad = (rollDeg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const dx = x - w * 0.5;
          const dy = y - h * 0.5;
          const sx = Math.max(0, Math.min(fullW - 1, Math.round(cx + cosA * dx - sinA * dy)));
          const sy = Math.max(0, Math.min(fullH - 1, Math.round(cy + sinA * dx + cosA * dy)));
          const ps = (sy * fullW + sx) * 4;
          const pd = (y * w + x) * 4;
          out[pd] = Math.min(255, Math.round(canvas[ps]! * gain));
          out[pd + 1] = Math.min(255, Math.round(canvas[ps + 1]! * gain));
          out[pd + 2] = Math.min(255, Math.round(canvas[ps + 2]! * gain));
          out[pd + 3] = 255;
        }
      }
      return out;
    };
    // Shift by 335 px on 420 px wide views -> (420 - 335)/420 = 20.2% overlap, with ±1.4° roll and brightness shift.
    const left = cropView(280, fullH * 0.5, -1.4, 0.92);
    const right = cropView(280 + 335, fullH * 0.5, 1.4, 1.08);
    const grays = [rgbaToLuminance(left, w, h), rgbaToLuminance(right, w, h)];
    const feats = [extractPanoramaFeatures(grays[0]!, left, 880), extractPanoramaFeatures(grays[1]!, right, 880)];
    const pair = matchFeaturePair(0, 1, feats[0]!, feats[1]!, grays[0]!, grays[1]!);
    expect(pair.matched).toBe(true);
    expect(pair.overlapFraction).toBeGreaterThanOrEqual(0.18);
    expect(pair.overlapFraction).toBeLessThanOrEqual(0.24);
    expect(pair.inliers.length).toBeGreaterThanOrEqual(20);
  });

  it('keeps a vertically panned panorama upright instead of rotating it 90 degrees sideways', () => {
    const w = 360;
    const h = 240;
    const fullW = 440;
    const fullH = 720;
    const canvas = new Uint8Array(fullW * fullH * 4);
    const hash = (ix: number, iy: number): number => {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const vNoise = (x: number, y: number, period: number): number => {
      const gx = x / period;
      const gy = y / period;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = hash(x0, y0);
      const b = hash(x0 + 1, y0);
      const c = hash(x0, y0 + 1);
      const d = hash(x0 + 1, y0 + 1);
      return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    };
    for (let y = 0; y < fullH; y += 1) {
      for (let x = 0; x < fullW; x += 1) {
        const n1 = vNoise(x, y, 26);
        const n2 = vNoise(x + 97, y + 61, 10);
        const n3 = vNoise(x + 313, y + 199, 5);
        const p = (y * fullW + x) * 4;
        canvas[p] = Math.round(Math.max(0, Math.min(1, 0.16 + 0.45 * n1 + 0.25 * n2 + 0.14 * n3)) * 255);
        canvas[p + 1] = Math.round(Math.max(0, Math.min(1, 0.18 + 0.35 * n1 + 0.30 * n2 + 0.17 * n3)) * 255);
        canvas[p + 2] = Math.round(Math.max(0, Math.min(1, 0.20 + 0.40 * (1 - n1) + 0.26 * n2 + 0.14 * n3)) * 255);
        canvas[p + 3] = 255;
      }
    }
    const ys = [0, 150, 300];
    const rgbas = ys.map((y0) => {
      const out = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        const srcRow = ((y0 + y) * fullW + 40) * 4;
        out.set(canvas.subarray(srcRow, srcRow + w * 4), y * w * 4);
      }
      return out;
    });
    const grays = rgbas.map((r) => rgbaToLuminance(r, w, h));
    const feats = rgbas.map((r, idx) => extractPanoramaFeatures(grays[idx]!, r, 640));
    const pairs = [];
    for (let i = 0; i < rgbas.length; i += 1) {
      for (let j = i + 1; j < rgbas.length; j += 1) {
        pairs.push(matchFeaturePair(i, j, feats[i]!, feats[j]!, grays[i]!, grays[j]!));
      }
    }
    const dims: ShotDimensions[] = rgbas.map((_, idx) => ({
      index: idx, name: `vert-${idx.toString()}.jpg`, fullWidth: w, fullHeight: h, workWidth: w, workHeight: h, exifFocalFullPx: null,
    }));
    const outcome = solvePanoramaGeometry(dims, feats, pairs);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const bounds = computePanoramaBounds(outcome, 0);
    // Stacked vertically (360 wide x ~540 tall): height must exceed width (upright, not rotated 90°).
    expect(bounds.cropH).toBeGreaterThan(bounds.cropW);
    expect(outcome.orderedIndices).toEqual([0, 1, 2]);
  });
});
