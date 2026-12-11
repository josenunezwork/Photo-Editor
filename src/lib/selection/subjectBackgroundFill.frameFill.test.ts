// Guards the frame render's boxed nearest-site fill and kept-shadow distance transform: on the fast path both run on
// the foreground box grown by their reach (8 steps for the fill, maxReach for the shade) instead of the whole output
// frame. Output must equal the plain path (fast paths off, whole frame) byte for byte, for products touching each frame
// edge, a product smaller than the reach, and a cast shadow (the distance stays whole-frame there: it reads past
// maxReach). The helpers are also compared with the whole-frame functions pixel by pixel at the exact reach, so a box
// one pixel short goes red.
import { afterEach, describe, expect, it } from 'vitest';
import { nearestSiteIndex } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  frameRenderHelpersForTest, frameSubjectOnBackground, setFrameFastPathsForTest, type FramedSubjectInput,
} from './subjectBackgroundFill';

const { frameBoxCalls, nearestSiteInBox, squaredDistanceInBox, squaredDistanceLean } = frameRenderHelpersForTest;

const SIDE = 160;
const BACKDROP = 232, FLOOR_SHADE = 36;
/** Soft ramp width (px): alpha 0.5 sits 10 px out, alpha below 0.2 from 17 px, so the fill reads up to 8 steps. */
const RAMP = 20;

type Kind = 'left' | 'right' | 'top' | 'bottom' | 'small' | 'cast' | 'large';

/**
 * A textured product with a 20 px soft ramp on its free sides, on a backdrop shaded within 26 px of the core (so the
 * kept shadow darkens the soft rim, where the filled foreground colour is composited). Edge kinds put the core against
 * that frame edge; 'small' is a 6 px core (maxReach 8 is longer); 'cast' adds a cast-shadow matte; 'large' fills most
 * of the frame (the boxed passes fall back to the whole frame).
 */
function scene(kind: Kind): FramedSubjectInput {
  const rgba = new Uint8Array(SIDE * SIDE * 4), clean = new Uint8Array(SIDE * SIDE * 4), subjectAlpha = new Uint8Array(SIDE * SIDE);
  const [cx0, cx1, cy0, cy1] = kind === 'left' ? [0, 45, 50, 110] : kind === 'right' ? [SIDE - 46, SIDE - 1, 50, 110]
    : kind === 'top' ? [50, 110, 0, 45] : kind === 'bottom' ? [50, 110, SIDE - 46, SIDE - 1]
      : kind === 'small' ? [77, 82, 77, 82] : kind === 'large' ? [20, 139, 20, 139] : [55, 105, 40, 100];
  const ramp = kind === 'small' ? 6 : RAMP;
  let x0 = SIDE, y0 = SIDE, x1 = -1, y1 = -1;
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const i = y * SIDE + x, p = i * 4;
      const ox = Math.max(cx0 - x, 0, x - cx1), oy = Math.max(cy0 - y, 0, y - cy1);
      const out = Math.max(ox, oy);
      const a = out === 0 ? 1 : Math.max(0, 1 - out / ramp);
      const floor = out <= 26 ? BACKDROP - FLOOR_SHADE * (1 - out / 30) : BACKDROP;
      const tint = [40 + ((x * 7) & 63), 60 + ((y * 5) & 63), 140 + (((x + y) * 3) & 63)];
      for (let c = 0; c < 3; c += 1) {
        rgba[p + c] = Math.round(a * tint[c]! + (1 - a) * floor);
        clean[p + c] = BACKDROP;
      }
      rgba[p + 3] = clean[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
      if (subjectAlpha[i]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
  }
  const canvas = { width: SIDE, height: SIDE };
  const castAlpha = new Uint8Array(SIDE * SIDE);
  if (kind === 'cast') for (let y = 100; y < 150; y += 1) for (let x = 30; x < 150; x += 1) castAlpha[y * SIDE + x] = 200;
  return {
    width: SIDE, height: SIDE, rgba, subjectAlpha, shadow: 'keep', filterStudioShadowStrokes: true,
    sweep: estimateStudioSweepField({ width: SIDE, height: SIDE, data: clean }),
    ...(kind === 'cast' ? { castShadow: { width: SIDE, height: SIDE, alpha: castAlpha, backdrop: [BACKDROP, BACKDROP, BACKDROP] as const } } : {}),
    targetSize: canvas,
    transform: {
      scale: 1, translateX: 0, translateY: 0, canvas, mode: 'centre',
      placedBox: { left: x0, top: y0, right: x1 + 1, bottom: y1 + 1 },
    },
  };
}

function counts(): Record<keyof typeof frameBoxCalls, number> {
  return { ...frameBoxCalls };
}

function delta(before: Record<keyof typeof frameBoxCalls, number>): Record<keyof typeof frameBoxCalls, number> {
  return {
    fillBoxed: frameBoxCalls.fillBoxed - before.fillBoxed, fillFull: frameBoxCalls.fillFull - before.fillFull,
    distanceBoxed: frameBoxCalls.distanceBoxed - before.distanceBoxed, distanceFull: frameBoxCalls.distanceFull - before.distanceFull,
  };
}

afterEach(() => setFrameFastPathsForTest(true));

describe('frame render boxed fill and kept-shadow distance', () => {
  for (const kind of ['left', 'right', 'top', 'bottom', 'small', 'cast', 'large'] as const) {
    it(`renders the ${kind} product byte-identically to the whole-frame path`, () => {
      const input = scene(kind);
      setFrameFastPathsForTest(true);
      const before = counts();
      const fast = frameSubjectOnBackground(input);
      const fastCalls = delta(before);
      setFrameFastPathsForTest(false);
      const reference = frameSubjectOnBackground(input);
      setFrameFastPathsForTest(true);
      expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba)), `${kind} rgba`).toBe(true);
      expect(Buffer.from(fast.alpha.buffer).equals(Buffer.from(reference.alpha.buffer)), `${kind} alpha`).toBe(true);
      expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint)), `${kind} footprint`).toBe(true);
      expect(fast.shadowStrokeDetected).toBe(reference.shadowStrokeDetected);
      // Rule 12: the boxed passes run where they should, and not where they must not.
      const boxedDistance = kind !== 'cast' && kind !== 'large', boxedFill = kind !== 'large';
      expect(fastCalls).toEqual({
        fillBoxed: boxedFill ? 1 : 0, fillFull: boxedFill ? 0 : 1,
        distanceBoxed: boxedDistance ? 1 : 0, distanceFull: boxedDistance ? 0 : 1,
      });
      // The kept shadow composites the soft rim (where the fill colour is read) in every boxed case.
      let rim = 0;
      for (let i = 0; i < fast.alpha.length; i += 1) if (fast.shadowFootprint[i] && fast.alpha[i]! > 0 && fast.alpha[i]! < 0.2) rim += 1;
      if (kind !== 'large') expect(rim, `${kind} composited soft-rim pixels`).toBeGreaterThan(20);
      console.log(`frameFill ${kind}: ${rim} composited soft-rim pixels, calls ${JSON.stringify(fastCalls)}`);
    });
  }

  it('gives every pixel the site and squared distance the whole-frame functions give, at the exact reach', () => {
    let fillCompared = 0, fillAtReach = 0, distanceCompared = 0, distanceAtReach = 0;
    for (const kind of ['left', 'right', 'top', 'bottom', 'small'] as const) {
      const alpha = scene(kind).subjectAlpha;
      const fg = Uint8Array.from(alpha, (a) => (a >= 128 ? 1 : 0));
      const boxed = nearestSiteInBox(fg, SIDE, SIDE, 8);
      expect(boxed, `${kind} fill box`).not.toBeNull();
      const { nearest, box } = boxed!;
      const bw = box.x1 - box.x0 + 1;
      const full = nearestSiteIndex(fg, SIDE, SIDE, 8);
      const distance = squaredDistanceLean(fg, SIDE, SIDE);
      for (let y = 0; y < SIDE; y += 1) {
        for (let x = 0; x < SIDE; x += 1) {
          const i = y * SIDE + x;
          const inside = x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
          const local = inside ? nearest[(y - box.y0) * bw + x - box.x0]! : -1;
          const mapped = local < 0 ? -1 : (Math.floor(local / bw) + box.y0) * SIDE + (local % bw) + box.x0;
          if (mapped !== full[i]) throw new Error(`${kind} fill differs at ${x},${y}: ${mapped} vs ${full[i]}`);
          fillCompared += 1;
          if (full[i]! >= 0 && distance[i]! >= 64) fillAtReach += 1;
        }
      }
      for (const reach of [8, 10]) {
        const inBox = squaredDistanceInBox(fg, SIDE, SIDE, reach);
        expect(inBox, `${kind} distance box`).not.toBeNull();
        const reachSq = reach * reach;
        for (let i = 0; i < SIDE * SIDE; i += 1) {
          const truth = distance[i]!, got = inBox![i]!;
          if (truth <= reachSq ? got !== truth : got <= reachSq) throw new Error(`${kind} distance differs at ${i}: ${got} vs ${truth}`);
          distanceCompared += 1;
          if (truth === reachSq) distanceAtReach += 1;
        }
      }
    }
    // The pixels right at each reach are reached (a box one pixel short loses them).
    expect(fillAtReach).toBeGreaterThan(100);
    expect(distanceAtReach).toBeGreaterThan(10);
    console.log(`frameFill helpers: ${fillCompared} fill and ${distanceCompared} distance pixels compared; at reach ${fillAtReach} / ${distanceAtReach}`);
  });

  it('falls back to the whole frame when the grown box covers most of it, and handles no sites', () => {
    const fg = new Uint8Array(SIDE * SIDE);
    for (let y = 10; y < 150; y += 1) for (let x = 10; x < 150; x += 1) fg[y * SIDE + x] = 1;
    expect(nearestSiteInBox(fg, SIDE, SIDE, 8)).toBeNull();
    expect(squaredDistanceInBox(fg, SIDE, SIDE, 8)).toBeNull();
    const none = new Uint8Array(SIDE * SIDE);
    expect(nearestSiteInBox(none, SIDE, SIDE, 8)!.nearest.length).toBe(0);
    const noSite = squaredDistanceLean(none, SIDE, SIDE)[0];
    expect(squaredDistanceInBox(none, SIDE, SIDE, 8)!.every((v) => v === noSite)).toBe(true);
  });
});
