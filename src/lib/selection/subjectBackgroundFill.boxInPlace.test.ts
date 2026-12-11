// Guards the frame render's in-place boxed passes: the nearest-site fill and the kept-shadow distance transform run on
// the frame's own planes restricted to the foreground box grown by their reach (no crop, no copy-back), up to a box
// share of 0.95, and `reachBounds` scans only that grown box. Frame output must equal the plain path (fast paths off,
// whole frame) byte for byte at box shares near 0.3, 0.7 and 0.9, for products touching each frame edge, and with a
// cast shadow (the distance stays whole-frame there: it reads past maxReach). The helpers are compared pixel by pixel
// with the whole-frame functions at the exact reach, so a box one pixel short goes red.
import { afterEach, describe, expect, it } from 'vitest';
import { nearestSiteIndex } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  frameRenderHelpersForTest, frameSubjectOnBackground, setFrameFastPathsForTest, type FramedSubjectInput,
} from './subjectBackgroundFill';

const { frameBoxCalls, nearestSiteInBox, squaredDistanceInGrownBox, squaredDistanceLean, reachBounds } = frameRenderHelpersForTest;

const SIDE = 200;
const BACKDROP = 232, FLOOR_SHADE = 36;

interface Case {
  readonly name: string;
  /** Inclusive core rectangle [x0, x1, y0, y1]. */
  readonly core: readonly [number, number, number, number];
  /** Soft ramp width outside the core (px). */
  readonly ramp: number;
  readonly cast?: boolean;
}

const CASES: readonly Case[] = [
  { name: 'share 0.3', core: [60, 140, 60, 140], ramp: 14 },
  { name: 'share 0.7', core: [30, 170, 30, 170], ramp: 8 },
  { name: 'share 0.9', core: [20, 179, 20, 179], ramp: 6 },
  { name: 'left edge', core: [0, 130, 30, 170], ramp: 8 },
  { name: 'right edge', core: [70, SIDE - 1, 30, 170], ramp: 8 },
  { name: 'top edge', core: [30, 170, 0, 130], ramp: 8 },
  { name: 'bottom edge', core: [30, 170, 70, SIDE - 1], ramp: 8 },
  { name: 'cast shadow', core: [50, 150, 40, 130], ramp: 10, cast: true },
];

/** A textured product with a soft ramp on its free sides, on a backdrop shaded within 26 px of the core. */
function scene(c: Case): FramedSubjectInput {
  const n = SIDE * SIDE;
  const rgba = new Uint8Array(n * 4), clean = new Uint8Array(n * 4), subjectAlpha = new Uint8Array(n);
  const [cx0, cx1, cy0, cy1] = c.core;
  let x0 = SIDE, y0 = SIDE, x1 = -1, y1 = -1;
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const i = y * SIDE + x, p = i * 4;
      const out = Math.max(Math.max(cx0 - x, 0, x - cx1), Math.max(cy0 - y, 0, y - cy1));
      const a = out === 0 ? 1 : Math.max(0, 1 - out / c.ramp);
      const floor = out <= 26 ? BACKDROP - FLOOR_SHADE * (1 - out / 30) : BACKDROP;
      const tint = [40 + ((x * 7) & 63), 60 + ((y * 5) & 63), 140 + (((x + y) * 3) & 63)];
      for (let k = 0; k < 3; k += 1) {
        rgba[p + k] = Math.round(a * tint[k]! + (1 - a) * floor);
        clean[p + k] = BACKDROP;
      }
      rgba[p + 3] = clean[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
      if (subjectAlpha[i]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  }
  const canvas = { width: SIDE, height: SIDE };
  const castAlpha = new Uint8Array(n);
  if (c.cast) for (let y = 120; y < 190; y += 1) for (let x = 30; x < 190; x += 1) castAlpha[y * SIDE + x] = 200;
  return {
    width: SIDE, height: SIDE, rgba, subjectAlpha, shadow: 'keep', filterStudioShadowStrokes: true,
    sweep: estimateStudioSweepField({ width: SIDE, height: SIDE, data: clean }),
    ...(c.cast ? { castShadow: { width: SIDE, height: SIDE, alpha: castAlpha, backdrop: [BACKDROP, BACKDROP, BACKDROP] as const } } : {}),
    targetSize: canvas,
    transform: {
      scale: 1, translateX: 0, translateY: 0, canvas, mode: 'centre',
      placedBox: { left: x0, top: y0, right: x1 + 1, bottom: y1 + 1 },
    },
  };
}

/** The frame render's maxReach for a scene (placed box longest side × 0.065, at least 8). */
function maxReachOf(input: FramedSubjectInput): number {
  const b = input.transform!.placedBox;
  return Math.max(8, Math.round(Math.max(b.right - b.left, b.bottom - b.top) * 0.065));
}

function share(box: { x0: number; x1: number; y0: number; y1: number }): number {
  return ((box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1)) / (SIDE * SIDE);
}

afterEach(() => setFrameFastPathsForTest(true));

describe('frame render in-place boxed fill and kept-shadow distance', () => {
  for (const c of CASES) {
    it(`renders ${c.name} byte-identically to the whole-frame path`, () => {
      const input = scene(c);
      setFrameFastPathsForTest(true);
      const before = { ...frameBoxCalls };
      const fast = frameSubjectOnBackground(input);
      const calls = {
        fillBoxed: frameBoxCalls.fillBoxed - before.fillBoxed, fillFull: frameBoxCalls.fillFull - before.fillFull,
        distanceBoxed: frameBoxCalls.distanceBoxed - before.distanceBoxed, distanceFull: frameBoxCalls.distanceFull - before.distanceFull,
      };
      setFrameFastPathsForTest(false);
      const reference = frameSubjectOnBackground(input);
      setFrameFastPathsForTest(true);
      expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba)), `${c.name} rgba`).toBe(true);
      expect(Buffer.from(fast.alpha.buffer).equals(Buffer.from(reference.alpha.buffer)), `${c.name} alpha`).toBe(true);
      expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint)), `${c.name} footprint`).toBe(true);
      expect(fast.shadowStrokeDetected).toBe(reference.shadowStrokeDetected);
      // Rule 12: the in-place passes run on every kind but the cast shadow's distance.
      expect(calls).toEqual({ fillBoxed: 1, fillFull: 0, distanceBoxed: c.cast ? 0 : 1, distanceFull: c.cast ? 1 : 0 });
      let footprint = 0;
      for (let i = 0; i < fast.shadowFootprint.length; i += 1) if (fast.shadowFootprint[i]) footprint += 1;
      expect(footprint, `${c.name} kept-shadow pixels`).toBeGreaterThan(50);
      console.log(`boxInPlace ${c.name}: ${footprint} shadow pixels, calls ${JSON.stringify(calls)}`);
    });
  }

  it('gives every pixel the site, squared distance and reach box the whole-frame functions give, at the exact reach', () => {
    let fillCompared = 0, fillAtReach = 0, distanceCompared = 0, distanceAtReach = 0;
    const shares: string[] = [];
    for (const c of CASES) {
      const input = scene(c);
      const fg = Uint8Array.from(input.subjectAlpha, (a) => (a >= 128 ? 1 : 0));
      const half = Uint8Array.from(input.subjectAlpha, (a) => (a >= 64 ? 1 : 0));
      const boxed = nearestSiteInBox(fg, SIDE, SIDE, 8);
      expect(boxed, `${c.name} fill box`).not.toBeNull();
      const { nearest, box } = boxed!;
      const bw = box.x1 - box.x0 + 1;
      const full = nearestSiteIndex(fg, SIDE, SIDE, 8);
      const fgDistance = squaredDistanceLean(fg, SIDE, SIDE);
      for (let y = 0; y < SIDE; y += 1) {
        for (let x = 0; x < SIDE; x += 1) {
          const i = y * SIDE + x;
          const inside = x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
          const local = inside ? nearest[(y - box.y0) * bw + x - box.x0]! : -1;
          const mapped = local < 0 ? -1 : (Math.floor(local / bw) + box.y0) * SIDE + (local % bw) + box.x0;
          if (mapped !== full[i]) throw new Error(`${c.name} fill differs at ${x},${y}: ${mapped} vs ${full[i]}`);
          fillCompared += 1;
          if (full[i]! >= 0 && fgDistance[i]! >= 64) fillAtReach += 1;
        }
      }
      const reach = maxReachOf(input), reachSq = reach * reach;
      const inBox = squaredDistanceInGrownBox(half, SIDE, SIDE, reach);
      expect(inBox, `${c.name} distance box`).not.toBeNull();
      const truth = squaredDistanceLean(half, SIDE, SIDE);
      for (let i = 0; i < SIDE * SIDE; i += 1) {
        const t = truth[i]!, got = inBox!.distSq[i]!;
        if (t <= reachSq ? got !== t : got <= reachSq) throw new Error(`${c.name} distance differs at ${i}: ${got} vs ${t}`);
        distanceCompared += 1;
        if (t === reachSq) distanceAtReach += 1;
      }
      expect(reachBounds(inBox!.distSq, SIDE, SIDE, reachSq, inBox!.box), `${c.name} reach box`)
        .toEqual(reachBounds(truth, SIDE, SIDE, reachSq));
      shares.push(`${c.name} fill ${share(box).toFixed(2)} distance ${share(inBox!.box).toFixed(2)}`);
    }
    // The share cases reach well past the old 0.5 cap.
    expect(share(nearestSiteInBox(Uint8Array.from(scene(CASES[2]!).subjectAlpha, (a) => (a >= 128 ? 1 : 0)), SIDE, SIDE, 8)!.box)).toBeGreaterThan(0.8);
    expect(fillAtReach).toBeGreaterThan(100);
    expect(distanceAtReach).toBeGreaterThan(10);
    console.log(`boxInPlace helpers: ${fillCompared} fill / ${distanceCompared} distance pixels; at reach ${fillAtReach} / ${distanceAtReach}; ${shares.join('; ')}`);
  });
});
