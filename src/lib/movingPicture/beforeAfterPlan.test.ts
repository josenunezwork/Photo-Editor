import { describe, expect, it } from 'vitest';

import {
  BEFORE_AFTER_FINAL_HOLD_SEC,
  BEFORE_AFTER_MAX_STEPS,
  BEFORE_AFTER_TRANSITION_SEC,
  beforeAfterGifSchedule,
  buildFilmTimeline,
  computeBeforeAfterDimensions,
  evaluateFilmTimeline,
  evaluateSlidingLine,
  measureFrameDifference,
  selectFilmSteps,
} from './beforeAfterPlan';
import { computeSideBySideLayout } from './beforeAfterRenderer';
import type { RgbaFrame } from './frameRenderer';

function solidFrame(width: number, height: number, r: number, g: number, b: number, a = 255): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width, height, data };
}

function withPatch(base: RgbaFrame, x0: number, y0: number, pw: number, ph: number, r: number, g: number, b: number): RgbaFrame {
  const data = new Uint8ClampedArray(base.data);
  for (let y = y0; y < Math.min(base.height, y0 + ph); y += 1) {
    for (let x = x0; x < Math.min(base.width, x0 + pw); x += 1) {
      const p = (y * base.width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width: base.width, height: base.height, data };
}

describe('beforeAfterPlan', () => {
  it('joins similar steps, caps at 8 transitions, and preserves Before and After', () => {
    const base = solidFrame(64, 64, 30, 30, 30);
    const tinyTweak = solidFrame(64, 64, 31, 30, 30);
    const candidates: RgbaFrame[] = [base, tinyTweak];
    for (let i = 1; i <= 12; i += 1) {
      const level = Math.min(255, 30 + i * 18);
      candidates.push(solidFrame(64, 64, level, level, level));
    }

    const selected = selectFilmSteps(candidates, BEFORE_AFTER_MAX_STEPS);
    expect(selected.frames.length).toBeLessThanOrEqual(BEFORE_AFTER_MAX_STEPS + 1);
    expect(selected.frames[0]).toBe(base);
    expect(selected.frames[selected.frames.length - 1]).toBe(candidates[candidates.length - 1]);
    expect(selected.joinedCount).toBeGreaterThanOrEqual(4);
    expect(selected.deltas).toHaveLength(selected.frames.length - 1);
  });

  it('registers localized edits and cutout alpha changes in visual difference', () => {
    const dark = solidFrame(64, 64, 24, 24, 24, 255);
    const withBadge = withPatch(dark, 4, 4, 12, 12, 245, 245, 245);
    const cutout = solidFrame(64, 64, 24, 24, 24, 0);

    expect(measureFrameDifference(dark, withBadge)).toBeGreaterThan(0.05);
    expect(measureFrameDifference(dark, cutout)).toBeGreaterThan(0.5);
  });

  it('builds a calm 5–10 s film with 200 ms fades, delta-weighted holds, side-by-side beat, and 2 s ending', () => {
    const timeline = buildFilmTimeline(8, [0.04, 0.45, 0.08]);
    expect(timeline.durationSec).toBe(8);
    expect(timeline.transitionSec).toBeCloseTo(BEFORE_AFTER_TRANSITION_SEC, 5);
    expect(timeline.finalHoldSec).toBeCloseTo(BEFORE_AFTER_FINAL_HOLD_SEC, 5);

    const stepHolds = timeline.segments.filter((s) => s.kind === 'step' && s.index > 0);
    expect(stepHolds).toHaveLength(3);
    const smallHold = stepHolds[0]!.endSec - stepHolds[0]!.startSec;
    const largeHold = stepHolds[1]!.endSec - stepHolds[1]!.startSec;
    expect(largeHold).toBeGreaterThan(smallHold * 1.8);

    const startState = evaluateFilmTimeline(timeline, 0.1);
    expect(startState.kind).toBe('step');
    expect(startState.beforeLabelOpacity).toBe(1);

    const sideSeg = timeline.segments.find((s) => s.kind === 'side-by-side');
    expect(sideSeg).toBeDefined();
    const sideState = evaluateFilmTimeline(timeline, (sideSeg!.startSec + sideSeg!.endSec) / 2);
    expect(sideState.kind).toBe('side-by-side');
    expect(sideState.pairLabelOpacity).toBe(1);

    const finalSeg = timeline.segments[timeline.segments.length - 1]!;
    expect(finalSeg.kind).toBe('final');
    expect(finalSeg.endSec - finalSeg.startSec).toBeCloseTo(2.0, 2);
    const endState = evaluateFilmTimeline(timeline, 7.9);
    expect(endState.kind).toBe('final');
    expect(endState.afterLabelOpacity).toBe(1);
    expect(endState.beforeLabelOpacity).toBe(0);
  });

  it('sweeps the sliding line smoothly across and back', () => {
    expect(evaluateSlidingLine(0)).toBe(1);
    expect(evaluateSlidingLine(0.26)).toBeCloseTo(0.5, 1);
    expect(evaluateSlidingLine(0.5)).toBe(0);
    expect(evaluateSlidingLine(0.74)).toBeCloseTo(0.5, 1);
    expect(evaluateSlidingLine(0.98)).toBe(1);
  });

  it('gives a GIF its exact length, one frame per still stretch, and no delay a browser would stretch', () => {
    for (const [kind, seconds] of [['film', 5], ['film', 8], ['film', 10], ['sliding-line', 6], ['sliding-line', 9.5]] as const) {
      const slots = beforeAfterGifSchedule(kind, seconds, [0.04, 0.45, 0.08]);
      expect(slots.reduce((sum, slot) => sum + slot.delayCs, 0)).toBe(seconds * 100);
      expect(Math.min(...slots.map((slot) => slot.delayCs))).toBeGreaterThanOrEqual(2);
    }
    const film = beforeAfterGifSchedule('film', 8, [0.04, 0.45, 0.08]);
    expect(film.length).toBeLessThan(35);
    expect(film[film.length - 1]!.delayCs).toBeGreaterThanOrEqual(198);
  });

  it('computes even MP4 dimensions and exact aspect ratios for Square, Tall, and Wide', () => {
    const squareMp4 = computeBeforeAfterDimensions(4000, 3000, 'square', 'mp4');
    expect(squareMp4).toEqual({ width: 1080, height: 1080 });

    const tallMp4 = computeBeforeAfterDimensions(4000, 3000, 'tall', 'mp4');
    expect(tallMp4.width % 2).toBe(0);
    expect(tallMp4.height % 2).toBe(0);
    expect(tallMp4.width / tallMp4.height).toBeCloseTo(9 / 16, 2);

    const wideMp4 = computeBeforeAfterDimensions(4000, 3000, 'wide', 'mp4');
    expect(wideMp4).toEqual({ width: 1920, height: 1080 });

    const wideStill = computeBeforeAfterDimensions(4000, 3000, 'wide', 'png');
    expect(wideStill.width / wideStill.height).toBeCloseTo(16 / 9, 2);
  });

  it('shows both photos whole, next to each other or stacked, whichever is larger', () => {
    const landscape = { width: 3000, height: 2000 };
    const portrait = { width: 2000, height: 3000 };
    for (const [src, w, h, stacked] of [
      [landscape, 1080, 1920, true], [landscape, 1080, 1080, true], [landscape, 1920, 1080, false],
      [portrait, 1080, 1080, false], [portrait, 1920, 1080, false],
    ] as const) {
      const { after, before, divider, stacked: isStacked } = computeSideBySideLayout(src, src, w, h);
      expect(isStacked).toBe(stacked);
      expect(before.width / before.height).toBeCloseTo(src.width / src.height, 2);
      expect(after.width / after.height).toBeCloseTo(src.width / src.height, 2);
      expect(stacked ? before.y + before.height : before.x + before.width).toBe(stacked ? divider.y : divider.x);
      expect(stacked ? after.y : after.x).toBe(stacked ? divider.y + divider.height : divider.x + divider.width);
    }
  });
});
