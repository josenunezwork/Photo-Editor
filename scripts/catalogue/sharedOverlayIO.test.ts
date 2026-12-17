import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeSource } from '../marketplaceBatch/decode';
import {
  MIN_COHORT_ALIGNMENTS,
  estimateDekelCohortOverlay,
  refuseHeldOutPath,
  type CohortAlignedFrame,
} from './sharedOverlayIO';

// Development photos are git-ignored: resolve them from this checkout (or GIMPSHOP_PHOTO_ROOT for a lane worktree).
const PHOTO_ROOT = process.env.GIMPSHOP_PHOTO_ROOT ?? fileURLToPath(new URL('../../tests/fixtures/photos', import.meta.url));
const DEV_COHORT_FILES = [
  'smb/lockers-1000/01-61362GY-A_f1.jpg',
  'smb/lockers-1000/02-62362TN-A_f.jpg',
  'smb/lockers-1000/03-63362BL-A_f1.jpg',
  'smb/lockers-1000/06-66016TN-A_f.jpg',
  'smb/mailboxes/02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg',
  'smb/mailboxes/03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg',
  'smb/mailboxes/04-free-standing-4c-horizontal-mailbox-unit-includes-3716s-czfu.jpg',
  'smb/mailboxes/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg',
] as const;
const DEV_COHORT_PRESENT = DEV_COHORT_FILES.every(rel => existsSync(join(PHOTO_ROOT, rel)));

function cropRgba(rgba: Uint8Array, width: number, x0: number, y0: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const start = ((y0 + y) * width + x0) * 4;
    out.set(rgba.subarray(start, start + w * 4), y * w * 4);
  }
  return out;
}

function buildWatermarkMask(width: number, height: number): Float32Array {
  const mask = new Float32Array(width * height);
  // Crisp geometric letter-like strokes inside [30..130, 30..110] with antialiased 1 px rim.
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const edge = x === x0 || x === x1 - 1 || y === y0 || y === y1 - 1;
        mask[y * width + x] = Math.max(mask[y * width + x]!, edge ? 0.55 : 1.0);
      }
    }
  };
  rect(34, 34, 46, 102);
  rect(46, 34, 72, 46);
  rect(46, 90, 72, 102);
  rect(84, 34, 96, 102);
  rect(96, 62, 122, 74);
  rect(112, 34, 124, 102);
  return mask;
}

function plantTranslucentWatermark(
  clean: Uint8Array,
  width: number,
  height: number,
  glyph: Float32Array,
  inkRgb: readonly [number, number, number],
  opacity: number,
  dx = 0,
  dy = 0,
): Uint8Array {
  const out = clean.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const gx = x - dx, gy = y - dy;
      if (gx < 0 || gx >= width || gy < 0 || gy >= height) continue;
      const g = glyph[gy * width + gx]!;
      if (g <= 0) continue;
      const a = g * opacity;
      const base = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        out[base + c] = Math.round((1 - a) * clean[base + c]! + a * inkRgb[c]!);
      }
    }
  }
  return out;
}

function syntheticScene(index: number, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const tones = [42, 74, 108, 146, 178, 212, 236, 92];
  const base = tones[index % tones.length]!;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Add scene-specific structural bars at distinct positions so K=2 has colliding edges.
      const bar = ((x + index * 23) % 71) < 8 ? (index % 2 ? 28 : -24) : 0;
      const shade = Math.round((x / width - 0.5) * 18 + (y / height - 0.5) * 12);
      rgba[i] = Math.max(0, Math.min(255, base + bar + shade));
      rgba[i + 1] = Math.max(0, Math.min(255, base + bar + shade - 4 + (index % 3) * 3));
      rgba[i + 2] = Math.max(0, Math.min(255, base + bar + shade - 6 + ((index + 1) % 3) * 4));
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('sharedOverlayIO Dekel cohort gate (K >= 6) and automatic single-photo fallback', () => {
  it('refuses held-out and engine-baselines paths', () => {
    const blocked = [
      '/tmp/holdout/photos',
      '/tmp/HeLdOuT-set',
      '/tmp/held-out/a.png',
      '/tmp/held_out/a.png',
      '/Users/test/.gimpshop-tools/engine-baselines/main',
    ];
    let adversarialRejected = 0;
    for (const candidate of blocked) {
      expect(() => refuseHeldOutPath(candidate)).toThrow(/refuses held-out paths/u);
      adversarialRejected++;
    }
    expect(adversarialRejected).toBe(blocked.length);
  });

  it('rejects K < 6 and duplicate-scene spoofing, falling back automatically to single-photo physics', () => {
    const width = 160, height = 140;
    const glyph = buildWatermarkMask(width, height);
    const ink: readonly [number, number, number] = [206, 69, 50];
    const opacity = 0.64;

    const makeFrame = (i: number): CohortAlignedFrame => ({
      id: `photo-${i}`,
      scene: `scene-${i}`,
      width,
      height,
      rgba: plantTranslucentWatermark(syntheticScene(i, width, height), width, height, glyph, ink, opacity),
    });

    const fallbackCalls: string[] = [];
    const fallback = (frame: CohortAlignedFrame, reason: string) => {
      fallbackCalls.push(`${frame.id}:${reason}`);
      const copy = frame.rgba.slice();
      copy[0] = Math.max(0, copy[0]! - 1);
      return copy;
    };

    for (const k of [2, 3, 5]) {
      fallbackCalls.length = 0;
      const frames = Array.from({ length: k }, (_, i) => makeFrame(i));
      // Even if a caller asks for minAlignments: 2, the K >= 6 stabilization floor holds.
      const result = estimateDekelCohortOverlay(frames, {
        minAlignments: 2,
        singlePhotoFallback: fallback,
      });
      expect(result.mode).toBe('single-photo-fallback');
      expect(result.estimate).toBeNull();
      expect(result.stats.requiredAlignments).toBe(MIN_COHORT_ALIGNMENTS);
      expect(result.stats.reached).toBe(1);
      expect(result.stats.cohortTriggered).toBe(0);
      expect(result.stats.fallbackTriggered).toBe(k);
      expect(result.stats.adversarialRejected).toBeGreaterThan(0);
      expect(result.stats.reason).toBe('below-min-cohort-size');
      expect(fallbackCalls.length).toBe(k);
    }

    // 6 frames where 2 are renamed duplicates of frame 0 (only 5 distinct scenes) must also be rejected.
    fallbackCalls.length = 0;
    const five = Array.from({ length: 5 }, (_, i) => makeFrame(i));
    const spoofed: CohortAlignedFrame[] = [
      ...five,
      { ...five[0]!, id: 'photo-dup', scene: 'spoofed-distinct-label' },
    ];
    const dupResult = estimateDekelCohortOverlay(spoofed, { singlePhotoFallback: fallback });
    expect(dupResult.mode).toBe('single-photo-fallback');
    expect(dupResult.stats.distinctScenes).toBe(5);
    expect(dupResult.stats.adversarialRejected).toBeGreaterThanOrEqual(2);
    expect(dupResult.stats.reason).toBe('duplicate-scenes-below-min');
    expect(fallbackCalls.length).toBe(6);
  });

  // Needs all eight real development photos (absent on CI); the synthetic K < 6 and clean-cohort cases above and below
  // cover the gate itself everywhere.
  it.skipIf(!DEV_COHORT_PRESENT)('activates Dekel gamma-sRGB cohort estimation at K = 8 on real dev photos with insideRgbMae <= 4.0 and 0 exterior writes', async () => {
    const width = 160, height = 140;
    const glyph = buildWatermarkMask(width, height);
    const ink: readonly [number, number, number] = [206, 69, 50];
    const opacity = 0.64;

    const cleans: Uint8Array[] = [];
    const frames: CohortAlignedFrame[] = [];
    for (const [idx, rel] of DEV_COHORT_FILES.entries()) {
      const fullPath = refuseHeldOutPath(join(PHOTO_ROOT, rel));
      const decoded = decodeSource(await readFile(fullPath));
      if (!decoded.ok) throw new Error(`Failed decoding dev photo ${rel}: ${decoded.reason}`);
      const clean = cropRgba(decoded.source.rgba, decoded.source.width, 320 + (idx % 3) * 20, 320, width, height);
      cleans.push(clean);
      const dx = idx === 1 ? 1 : idx === 2 ? -1 : 0;
      const marked = plantTranslucentWatermark(clean, width, height, glyph, ink, opacity, dx, 0);
      frames.push({ id: `dev-${idx}`, scene: rel, width, height, rgba: marked });
    }

    const authorizedMask = new Uint8Array(width * height);
    const protectedMask = new Uint8Array(width * height);
    for (let y = 20; y < 120; y++) {
      for (let x = 20; x < 140; x++) authorizedMask[y * width + x] = 255;
    }
    // Protect a 4x4 hardware rivet inside the authorized region.
    for (let y = 50; y < 54; y++) {
      for (let x = 50; x < 54; x++) {
        protectedMask[y * width + x] = 255;
        authorizedMask[y * width + x] = 0;
      }
    }

    const result = estimateDekelCohortOverlay(frames, { authorizedMask, protectedMask });
    expect(result.mode).toBe('dekel-cohort');
    expect(result.estimate).not.toBeNull();
    expect(result.stats.reached).toBe(1);
    expect(result.stats.cohortTriggered).toBe(8);
    expect(result.stats.verifiedAlignments).toBe(8);
    expect(Math.abs(result.estimate!.opacity - opacity)).toBeLessThan(0.05);
    for (let c = 0; c < 3; c++) {
      expect(Math.abs(result.estimate!.meanInkRgb[c]! - ink[c]!)).toBeLessThan(8);
    }

    let totalErr = 0, totalCount = 0, outsideWrites = 0, protectedWrites = 0, alphaWrites = 0;
    for (let idx = 0; idx < frames.length; idx++) {
      const frame = frames[idx]!;
      const clean = cleans[idx]!;
      const out = result.outputs.get(frame.id)!;
      const dx = idx === 1 ? 1 : idx === 2 ? -1 : 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const p = y * width + x;
          const base = p * 4;
          if (out[base + 3] !== frame.rgba[base + 3]) alphaWrites++;
          const changed = out[base] !== frame.rgba[base]
            || out[base + 1] !== frame.rgba[base + 1]
            || out[base + 2] !== frame.rgba[base + 2];
          if (protectedMask[p] && changed) protectedWrites++;
          if (authorizedMask[p] !== 255 && changed) outsideWrites++;
          const gx = x - dx;
          if (authorizedMask[p] === 255 && gx >= 0 && gx < width && glyph[y * width + gx]! >= 0.5) {
            for (let c = 0; c < 3; c++) totalErr += Math.abs(out[base + c]! - clean[base + c]!);
            totalCount += 3;
          }
        }
      }
    }
    const insideRgbMae = totalErr / totalCount;
    expect(outsideWrites).toBe(0);
    expect(protectedWrites).toBe(0);
    expect(alphaWrites).toBe(0);
    expect(insideRgbMae).toBeLessThanOrEqual(4.0);
    console.log(
      `sharedOverlayIO Dekel K=8 dev cohort: reached=${result.stats.reached}, `
      + `cohortTriggered=${result.stats.cohortTriggered}, insideRgbMae=${insideRgbMae.toFixed(3)}, `
      + `opacity=${result.estimate!.opacity.toFixed(3)}, outsideWrites=${outsideWrites}`,
    );
  });

  it('leaves clean unmarked 6-photo cohorts untouched via insufficient-overlay-support fallback', () => {
    const width = 128, height = 112;
    const frames: CohortAlignedFrame[] = Array.from({ length: 6 }, (_, i) => ({
      id: `clean-${i}`,
      scene: `clean-scene-${i}`,
      width,
      height,
      rgba: syntheticScene(i, width, height),
    }));
    const result = estimateDekelCohortOverlay(frames);
    expect(result.mode).toBe('single-photo-fallback');
    expect(result.stats.cohortTriggered).toBe(0);
    for (const frame of frames) {
      expect(Buffer.from(result.outputs.get(frame.id)!).equals(Buffer.from(frame.rgba))).toBe(true);
    }
  });
});
