import { describe, expect, it } from 'vitest';
import { chooseMarketplaceCutout, estimateStudioSweepField, plainBackgroundCutout, warmPaperHoleHolds } from './plainBackgroundCutout';

/** A lit studio paper falling off toward the bottom and the sides, with a dark product in the middle. */
function paperSweep(base: readonly [number, number, number], product: readonly [number, number, number] = [40, 32, 28], handle = false) {
  const width = 240, height = 240, data = new Uint8Array(width * height * 4), truth = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const ring = Math.hypot(x - 160, y - 130);
    // A closed mug handle: a ring joined to the body, with paper showing through its hole.
    const inside = (x - 120) ** 2 / 34 ** 2 + (y - 130) ** 2 / 52 ** 2 < 1 || (handle && ring >= 14 && ring <= 24);
    const light = 1 - 34 / 255 * (0.65 * y / height + 0.35 * Math.abs(x - 120) / 120);
    truth[i] = inside ? 255 : 0;
    data.set([...(inside ? product : base.map(v => Math.round(v * light))), 255], i * 4);
  }
  return { width, height, data, truth };
}
function iou(a: Uint8Array, b: Uint8Array) {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i]! >= 128 && b[i]! >= 128) intersection++; if (a[i]! >= 128 || b[i]! >= 128) union++; }
  return union ? intersection / union : 1;
}
function fnv(...parts: (Uint8Array | undefined)[]) {
  let h = 0x811c9dc5;
  for (const part of parts) for (const v of part ?? []) h = Math.imul(h ^ v, 0x01000193) >>> 0;
  return h.toString(16);
}

describe('warm studio paper falls back to the mid-tone sweep field', () => {
  it('cuts a dark product out of beige paper the default sweep field refuses', () => {
    const input = paperSweep([222, 200, 170]);
    expect(estimateStudioSweepField(input)).toBeNull();
    const cut = chooseMarketplaceCutout(input, null);
    expect(cut?.method).toBe('plain-background');
    // The warm-paper matte carries no field: callers read `sweep` as the default-option field.
    expect(cut?.sweep).toBeUndefined();
    const score = iou(cut!.alpha, input.truth);
    console.info(`warm-paper beige: IoU=${score.toFixed(4)}`);
    expect(score).toBeGreaterThan(0.97);
    expect(plainBackgroundCutout(input)).toEqual(cut!.alpha);
  });

  it('leaves a pale sweep on the default field, byte-identical to main', () => {
    const input = paperSweep([244, 242, 238]);
    const field = estimateStudioSweepField(input);
    expect(field).not.toBeNull();
    const cut = chooseMarketplaceCutout(input, null);
    expect(cut?.sweep).toEqual(field);
    // Pinned from main at 556f2b28 (before the warm-paper fallback existed).
    expect(fnv(cut!.alpha, cut!.seedAlpha)).toBe('1510240d');
  });

  it('holds a beige-paper mug whose closed handle shows paper through it instead of releasing that paper', () => {
    const input = paperSweep([222, 200, 170], [40, 32, 28], true);
    expect(estimateStudioSweepField(input)).toBeNull();
    const before = { ...warmPaperHoleHolds };
    expect(chooseMarketplaceCutout(input, null)).toBeNull();
    expect(warmPaperHoleHolds.reached).toBe(before.reached + 1);
    expect(warmPaperHoleHolds.held).toBe(before.held + 1);
  });

  it.each([
    ['cool blue paper', [150, 175, 225]],
    ['saturated red backdrop', [210, 40, 40]],
    ['saturated blue backdrop', [40, 70, 210]],
  ] as const)('does not treat %s as a sweep', (_name, base) => {
    const input = paperSweep(base);
    expect(estimateStudioSweepField(input)).toBeNull();
    expect(chooseMarketplaceCutout(input, null)).toBeNull();
  });
});
