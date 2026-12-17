// Guards the reach-bounded kept-shadow loops of both entry points: the darkening loop, the soft-edge shade carry and
// the shadow compositing now walk the reach box (pixels with distSq <= maxReach²) instead of the frame on the fast path.
// Output must equal the plain path (fast paths off, whole frame) byte for byte. The cases put the product one pixel
// from a frame edge, so the reach box is cut by that edge on one side only, and join a shadow band to the product only
// through a one-pixel bridge along that edge: losing the edge column or row of the box disconnects the band, and the
// kept-shadow filter's connected flood then drops it from the output.
import { afterEach, describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  frameSubjectOnBackground, replaceSubjectBackground, setFrameFastPathsForTest, type FramedSubjectInput,
  type SubjectBackgroundFillOptions,
} from './subjectBackgroundFill';

const SIDE = 240;
const BACKDROP = 230, SHADE = 190;
const PRODUCT: readonly [number, number, number] = [30, 60, 140];

type Edge = 'left' | 'right' | 'bottom';

/**
 * In (u, v) coordinates, u the distance from the touched edge and v along it: the product fills u 1..80, v 10..170
 * (longest side 161, so maxReach 10); a one-pixel bridge of shade at u 0, v 10..179; a shade band at v 173..179,
 * u 0..80, three to nine pixels past the product's end and kept apart from it by two clean rows (v 171..172).
 */
function edgeCase(edge: Edge): SubjectBackgroundFillOptions {
  const rgba = new Uint8Array(SIDE * SIDE * 4), clean = new Uint8Array(SIDE * SIDE * 4), subjectAlpha = new Uint8Array(SIDE * SIDE);
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      const [u, v] = edge === 'left' ? [x, y] : edge === 'right' ? [SIDE - 1 - x, y] : [SIDE - 1 - y, x];
      const i = y * SIDE + x, p = i * 4;
      const product = u >= 1 && u <= 80 && v >= 10 && v <= 170;
      const shaded = !product && ((u === 0 && v >= 10 && v <= 179) || (v >= 173 && v <= 179 && u <= 80));
      for (let c = 0; c < 3; c += 1) {
        rgba[p + c] = product ? PRODUCT[c]! : shaded ? SHADE : BACKDROP;
        clean[p + c] = product ? PRODUCT[c]! : BACKDROP;
      }
      rgba[p + 3] = clean[p + 3] = 255;
      if (product) subjectAlpha[i] = 255;
    }
  }
  return {
    width: SIDE, height: SIDE, rgba, subjectAlpha, shadow: 'keep', filterStudioShadowStrokes: true,
    sweep: estimateStudioSweepField({ width: SIDE, height: SIDE, data: clean }),
  };
}

/** The frame render at scale 1 with no offset, so its output grid is the source grid and the product keeps its edge. */
function framedAtIdentity(options: SubjectBackgroundFillOptions): FramedSubjectInput {
  let x0 = SIDE, y0 = SIDE, x1 = -1, y1 = -1;
  for (let i = 0; i < options.subjectAlpha.length; i += 1) {
    if (!options.subjectAlpha[i]) continue;
    const x = i % SIDE, y = (i - x) / SIDE;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const canvas = { width: SIDE, height: SIDE };
  return {
    ...options,
    targetSize: canvas,
    transform: {
      scale: 1, translateX: 0, translateY: 0, canvas, mode: 'centre',
      placedBox: { left: x0, top: y0, right: x1 + 1, bottom: y1 + 1 },
    },
  };
}

function bothPaths<T>(run: () => T): { fast: T; reference: T } {
  setFrameFastPathsForTest(true);
  const fast = run();
  setFrameFastPathsForTest(false);
  const reference = run();
  setFrameFastPathsForTest(true);
  return { fast, reference };
}

/** Footprint pixels inside the band (v 173..179) at u >= 20: the ones only the edge bridge keeps. */
function bandFootprint(edge: Edge, footprint: Uint8Array): number {
  let count = 0;
  for (let v = 173; v <= 179; v += 1) {
    for (let u = 20; u <= 80; u += 1) {
      const [x, y] = edge === 'left' ? [u, v] : edge === 'right' ? [SIDE - 1 - u, v] : [v, SIDE - 1 - u];
      count += footprint[y * SIDE + x]!;
    }
  }
  return count;
}

afterEach(() => setFrameFastPathsForTest(true));

describe('kept-shadow loops bounded to the reach box', () => {
  for (const edge of ['left', 'right', 'bottom'] as const) {
    it(`replaceSubjectBackground matches the whole-frame path with the product one pixel from the ${edge} edge`, () => {
      const input = edgeCase(edge);
      const { fast, reference } = bothPaths(() => replaceSubjectBackground(input));
      // The band survives only through the edge bridge: proof the case reaches the box's cut edge.
      const band = bandFootprint(edge, reference.shadowFootprint);
      expect(band).toBeGreaterThan(200);
      expect(bandFootprint(edge, fast.shadowFootprint)).toBe(band);
      expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint))).toBe(true);
      expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba))).toBe(true);
      expect(fast.shadowStrokeDetected).toBe(reference.shadowStrokeDetected);
    });

    it(`frameSubjectOnBackground matches the whole-frame path with the product one pixel from the ${edge} edge`, () => {
      const input = framedAtIdentity(edgeCase(edge));
      const { fast, reference } = bothPaths(() => frameSubjectOnBackground(input));
      const band = bandFootprint(edge, reference.shadowFootprint);
      expect(band).toBeGreaterThan(200);
      expect(bandFootprint(edge, fast.shadowFootprint)).toBe(band);
      expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint))).toBe(true);
      expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba))).toBe(true);
      expect(fast.shadowStrokeDetected).toBe(reference.shadowStrokeDetected);
    });
  }

  it('keeps the whole frame for a cast shadow, which darkens pixels outside the reach box', () => {
    const base = edgeCase('left');
    const rgba = base.rgba.slice(), alpha = new Uint8Array(SIDE * SIDE);
    // A cast shade far past maxReach (u 150..200, v 60..120), marked by the cast matte.
    for (let y = 60; y <= 120; y += 1) {
      for (let x = 150; x <= 200; x += 1) {
        alpha[y * SIDE + x] = 255;
        for (let c = 0; c < 3; c += 1) rgba[(y * SIDE + x) * 4 + c] = SHADE;
      }
    }
    const input: FramedSubjectInput = {
      ...framedAtIdentity({ ...base, rgba }),
      castShadow: { width: SIDE, height: SIDE, alpha, backdrop: [BACKDROP, BACKDROP, BACKDROP] },
    };
    const { fast, reference } = bothPaths(() => frameSubjectOnBackground(input));
    let castFootprint = 0;
    for (let y = 60; y <= 120; y += 1) for (let x = 150; x <= 200; x += 1) castFootprint += reference.shadowFootprint[y * SIDE + x]!;
    expect(castFootprint).toBeGreaterThan(2000);
    expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint))).toBe(true);
    expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba))).toBe(true);
  });

  it('cuts the band off when the bridge is missing (the case depends on the edge pixels)', () => {
    const input = edgeCase('left');
    const rgba = input.rgba.slice();
    // Repaint the bridge rows the band needs (v 171..179 at u 0) as clean backdrop.
    for (let y = 171; y <= 179; y += 1) for (let c = 0; c < 3; c += 1) rgba[y * SIDE * 4 + c] = BACKDROP;
    const result = replaceSubjectBackground({ ...input, rgba });
    expect(bandFootprint('left', result.shadowFootprint)).toBe(0);
  });
});
