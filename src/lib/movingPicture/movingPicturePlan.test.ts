import { describe, expect, it } from 'vitest';

import { readWish } from '@/lib/command/searchWishes';

import { detectMainSubjectFocus } from './mainSubjectFocus';
import {
  buildGifFrameSchedule,
  computeCropRect,
  computeOutputDimensions,
  estimateMovingPictureBytes,
  evaluateMotionPhase,
  GIF_MAX_LONG_EDGE,
  MP4_MAX_LONG_EDGE,
} from './movingPicturePlan';

describe('movingPicturePlan', () => {
  it('caps output dimensions cleanly for MP4 (<=1920 even) and GIF (<=800)', () => {
    const mp4Photo = computeOutputDimensions(6000, 4000, 'photo', 'mp4');
    expect(mp4Photo).toEqual({ width: 1920, height: 1280 });
    expect(mp4Photo.width % 2).toBe(0);
    expect(mp4Photo.height % 2).toBe(0);

    const mp4Square = computeOutputDimensions(6000, 4000, 'square', 'mp4');
    expect(mp4Square).toEqual({ width: 1080, height: 1080 });

    const mp4Upright = computeOutputDimensions(6000, 4000, 'upright', 'mp4');
    expect(mp4Upright).toEqual({ width: 1080, height: 1920 });
    expect(Math.max(mp4Upright.width, mp4Upright.height)).toBeLessThanOrEqual(MP4_MAX_LONG_EDGE);

    const gifPhoto = computeOutputDimensions(6000, 4000, 'photo', 'gif');
    expect(Math.max(gifPhoto.width, gifPhoto.height)).toBeLessThanOrEqual(GIF_MAX_LONG_EDGE);
    expect(gifPhoto).toEqual({ width: 800, height: 533 });

    const gifUpright = computeOutputDimensions(1600, 1067, 'upright', 'gif');
    expect(Math.max(gifUpright.width, gifUpright.height)).toBeLessThanOrEqual(GIF_MAX_LONG_EDGE);
    expect(gifUpright).toEqual({ width: 450, height: 800 });
  });

  it('keeps crop rectangles strictly inside source bounds at exact aspect ratio', () => {
    for (const focus of [{ x: 0.05, y: 0.05 }, { x: 0.95, y: 0.95 }, { x: 0.72, y: 0.31 }]) {
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        const rect = computeCropRect(1600, 1067, 9 / 16, focus, p);
        expect(rect.x).toBeGreaterThanOrEqual(-1e-6);
        expect(rect.y).toBeGreaterThanOrEqual(-1e-6);
        expect(rect.x + rect.width).toBeLessThanOrEqual(1600 + 1e-6);
        expect(rect.y + rect.height).toBeLessThanOrEqual(1067 + 1e-6);
        expect(rect.width / rect.height).toBeCloseTo(9 / 16, 5);
      }
    }
  });

  it('repeats seamlessly without a jump across the loop seam for all three kinds', () => {
    const before0 = evaluateMotionPhase('before-after', 0);
    const beforeEnd = evaluateMotionPhase('before-after', 1 - 1 / 150);
    const beforeMid = evaluateMotionPhase('before-after', 0.5);
    expect(before0).toEqual({ kind: 'before-after', reveal: 0 });
    expect(beforeEnd).toEqual({ kind: 'before-after', reveal: 0 });
    expect(beforeMid).toEqual({ kind: 'before-after', reveal: 1 });

    const zoom0 = evaluateMotionPhase('slow-zoom', 0);
    const zoomEnd = evaluateMotionPhase('slow-zoom', 1 - 1 / 150);
    const zoomMid = evaluateMotionPhase('slow-zoom', 0.5);
    expect(zoom0.kind === 'slow-zoom' && zoom0.zoomProgress).toBeCloseTo(0, 6);
    expect(zoomEnd.kind === 'slow-zoom' && zoomEnd.zoomProgress).toBeLessThan(0.001);
    expect(zoomMid.kind === 'slow-zoom' && zoomMid.zoomProgress).toBeCloseTo(1, 6);

    const built0 = evaluateMotionPhase('built-up', 0, 4);
    const builtEnd = evaluateMotionPhase('built-up', 1 - 1 / 150, 4);
    expect(built0).toEqual({ kind: 'built-up', fromIndex: 0, toIndex: 0, blend: 0 });
    expect(builtEnd).toEqual({ kind: 'built-up', fromIndex: 0, toIndex: 0, blend: 0 });
  });
});

describe('detectMainSubjectFocus', () => {
  it('finds an off-center subject against a split sky-and-ground background', () => {
    const width = 120;
    const height = 80;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        // Split sky top / muted ground bottom
        const isSky = y < 44;
        let r = isSky ? 135 : 95;
        let g = isSky ? 180 : 115;
        let b = isSky ? 225 : 85;
        // Distinct coral-orange subject centered around (x = 0.72, y = 0.45)
        const dx = x - 86;
        const dy = y - 36;
        if (dx * dx + dy * dy < 13 * 13) {
          r = 225;
          g = 75;
          b = 60;
        }
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }

    const focus = detectMainSubjectFocus({ width, height, data });
    expect(focus.x).toBeGreaterThan(0.6);
    expect(focus.x).toBeLessThan(0.84);
    expect(focus.y).toBeGreaterThan(0.32);
    expect(focus.y).toBeLessThan(0.58);
  });

  it('locks onto an isolated white cut-out on a transparent canvas using alpha silhouette', () => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 25; y < 45; y += 1) {
      for (let x = 15; x < 35; x += 1) {
        const p = (y * width + x) * 4;
        data[p] = 255;
        data[p + 1] = 255;
        data[p + 2] = 255;
        data[p + 3] = 255;
      }
    }
    const focus = detectMainSubjectFocus({ width, height, data });
    expect(focus.x).toBeCloseTo(0.25, 2);
    expect(focus.y).toBeCloseTo(0.35, 2);
  });
});

describe('moving picture search wishes', () => {
  it('matches "before and after video" and "export video" without triggering the no-video-editing refusal', () => {
    const ba = readWish('make a before and after video', () => null);
    expect(ba?.keys).toEqual(['File > export moving picture']);
    expect(ba?.note).not.toContain('no video editing');

    const exportVideo = readWish('export video', () => null);
    expect(exportVideo?.keys).toEqual(['File > export moving picture']);
    expect(exportVideo?.note).not.toContain('no video editing');

    const editVideo = readWish('edit video', () => null);
    expect(editVideo?.keys[0]).toBe('File > export moving picture');
    expect(editVideo?.note).toContain('no video editing');
  });
});

describe('buildGifFrameSchedule', () => {
  it('preserves exact duration and browser-safe delays while thinning slow holds across all movements', () => {
    for (const duration of [3, 5, 8]) {
      const targetCs = Math.round(duration * 100);
      for (const kind of ['slow-zoom', 'before-after', 'built-up'] as const) {
        const schedule = buildGifFrameSchedule(kind, duration, 3);
        expect(schedule.length).toBeGreaterThanOrEqual(8);
        expect(schedule.length).toBeLessThan(duration * 14);
        expect(schedule.reduce((sum, slot) => sum + slot.delayCs, 0)).toBe(targetCs);
        for (const slot of schedule) {
          expect(slot.delayCs).toBeGreaterThanOrEqual(2);
          expect(slot.phase).toBeGreaterThanOrEqual(0);
          expect(slot.phase).toBeLessThan(1);
        }
      }
    }
  });

  it('merges adjacent hold slots without duplicate hold frames across Built up stage counts', () => {
    for (const duration of [3, 5, 8]) {
      for (const stages of [2, 3, 10, 16]) {
        const schedule = buildGifFrameSchedule('built-up', duration, stages);
        let prevHoldStage = -1;
        for (const slot of schedule) {
          const motion = evaluateMotionPhase('built-up', slot.phase, stages);
          expect(motion.kind).toBe('built-up');
          if (motion.kind === 'built-up' && motion.fromIndex === motion.toIndex) {
            expect(motion.fromIndex).not.toBe(prevHoldStage);
            prevHoldStage = motion.fromIndex;
          } else {
            prevHoldStage = -1;
          }
        }
      }
    }
  });
});

describe('estimateMovingPictureBytes', () => {
  it('scales small MP4s down proportionally and estimates compact GIFs under 10 MB at 800×800 5 s', () => {
    const tinyMp4 = estimateMovingPictureBytes({ width: 300, height: 200 }, 3, 'mp4', 'slow-zoom');
    const hdMp4 = estimateMovingPictureBytes({ width: 1920, height: 1280 }, 3, 'mp4', 'slow-zoom');
    expect(tinyMp4).toBeLessThan(400_000);
    expect(hdMp4).toBeGreaterThan(5_000_000);
    expect(hdMp4).toBeLessThan(7_000_000);

    const wipeGif = estimateMovingPictureBytes({ width: 800, height: 800 }, 5, 'gif', 'before-after');
    const builtGif = estimateMovingPictureBytes({ width: 800, height: 800 }, 5, 'gif', 'built-up', 3);
    const zoomGif = estimateMovingPictureBytes({ width: 800, height: 800 }, 5, 'gif', 'slow-zoom');
    expect(zoomGif).toBeGreaterThan(wipeGif * 3);
    expect(builtGif).toBeGreaterThan(wipeGif);
    expect(zoomGif).toBeGreaterThan(5_000_000);
    expect(zoomGif).toBeLessThan(10_000_000);
  });
});
