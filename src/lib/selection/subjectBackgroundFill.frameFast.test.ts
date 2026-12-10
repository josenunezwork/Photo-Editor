import { afterEach, describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import {
  decontaminateSubjectForeground, encodeLinearFrameFast, frameSubjectOnBackground, replaceSubjectBackground, setFrameFastPathsForTest,
  type FramedSubjectInput,
} from './subjectBackgroundFill';

/** Mulberry32: the same frames every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sweep-lit backdrop with a soft (or hard) product, optional floor shade, optional contact with the frame edge. */
function syntheticFrame(seed: number): FramedSubjectInput {
  const random = seeded(seed);
  const width = 40 + Math.floor(random() * 90), height = 40 + Math.floor(random() * 90);
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const edgeContact = random() < 0.25;
  const cx = width * (0.35 + random() * 0.3), cy = height * (0.35 + random() * 0.25);
  const rx = width * (0.15 + random() * 0.2), ry = edgeContact ? height : height * (0.15 + random() * 0.2);
  const soft = random() < 0.2 ? 0.01 : 0.5 + random() * 4;
  const base = 200 + Math.floor(random() * 50), tilt = Math.floor(random() * 12);
  const body = [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  const glass = random() < 0.2;
  const shadowDepth = random() < 0.6 ? 6 + random() * 30 : 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const a = Math.max(0, Math.min(1, (1 - Math.sqrt(dx * dx + dy * dy)) * Math.min(rx, ry) / soft + 0.5));
      const footY = cy + ry;
      const shade = shadowDepth && y > footY && y < footY + height * 0.12 && Math.abs(x - cx) < rx
        ? shadowDepth * (1 - (y - footY) / (height * 0.12)) : 0;
      const backdrop = base + Math.round((tilt * y) / height) - shade;
      for (let c = 0; c < 3; c += 1) {
        const product = glass ? backdrop - 4 - c : body[c]! + ((x * 3 + y * 5 + c * 11) & 15) - 8;
        rgba[p + c] = Math.max(0, Math.min(255, Math.round(a * product + (1 - a) * backdrop + (random() - 0.5) * 3)));
      }
      rgba[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  const useSweep = random() < 0.7;
  const sweep = useSweep ? estimateStudioSweepField({ width, height, data: rgba }) : null;
  const shadowPick = random();
  const toneLuts = random() < 0.3
    ? ([0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(v * (0.9 + c * 0.05) + 6))))) as [Uint8Array, Uint8Array, Uint8Array]
    : null;
  const background: [number, number, number] = random() < 0.5 ? [255, 255, 255]
    : [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)];
  const side = 30 + Math.floor(random() * 80);
  return {
    width, height, rgba, subjectAlpha, sweep, background, toneLuts,
    shadow: shadowPick < 0.5 ? 'keep' : shadowPick < 0.8 ? 'rebuild' : 'none',
    refractiveTrimap: glass && random() < 0.7,
    allowNearBottomShadow: random() < 0.5,
    filterStudioShadowStrokes: random() < 0.3,
    glassBodyOnlyWhenRecognised: random() < 0.3,
    preserveFramingDetail: random() < 0.3,
    targetSize: { width: side, height: Math.max(20, Math.round(side * (0.6 + random() * 0.8))) },
    targetFill: 0.6 + random() * 0.35,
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

afterEach(() => setFrameFastPathsForTest(true));

describe('subjectBackgroundFill fast frame paths', () => {
  it('encodes every linear value to the same byte as encodeLinear', () => {
    setFrameFastPathsForTest(true);
    const values: number[] = [0, -0, -1, 1, 2, Number.NaN, Infinity, -Infinity, 1e-300, 5e-324, 1 - 2 ** -53];
    // Both sides of every rounding step: the code steps where 255 * sRGB(v) crosses k - 0.5.
    for (let k = 1; k < 256; k += 1) {
      const srgb = (k - 0.5) / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      for (const scale of [1 - 1e-9, 1 - 1e-12, 1 - 1e-14, 1 - 2 ** -52, 1, 1 + 2 ** -52, 1 + 1e-14, 1 + 1e-12, 1 + 1e-9]) values.push(linear * scale);
      for (let ulp = -4; ulp <= 4; ulp += 1) values.push(linear + ulp * Number.EPSILON * linear);
    }
    const random = seeded(7);
    for (let i = 0; i < 300_000; i += 1) values.push(random(), random() ** 3, random() * 0.01);
    for (let v = 0; v < 256; v += 1) values.push(SRGB8_TO_LINEAR[v]!);
    let mismatches = 0;
    for (const value of values) if (encodeLinearFrameFast(value) !== encodeLinear(value)) mismatches += 1;
    expect(mismatches).toBe(0);
    expect(values.length).toBeGreaterThan(900_000);
  });

  it('renders 200 seeded synthetic frames byte-identically to the plain path', () => {
    let opaqueOutputPixels = 0, softOutputPixels = 0, compared = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const input = syntheticFrame(seed);
      const { fast, reference } = bothPaths(() => frameSubjectOnBackground(input));
      expect(Buffer.from(fast.rgba).equals(Buffer.from(reference.rgba)), `frame ${seed} rgba`).toBe(true);
      expect(Buffer.from(fast.alpha.buffer).equals(Buffer.from(reference.alpha.buffer)), `frame ${seed} alpha`).toBe(true);
      expect(Buffer.from(fast.shadowFootprint).equals(Buffer.from(reference.shadowFootprint)), `frame ${seed} shadow`).toBe(true);
      expect(Buffer.from(fast.resampledSource).equals(Buffer.from(reference.resampledSource)), `frame ${seed} source`).toBe(true);
      expect(fast.shadowStrokeDetected).toBe(reference.shadowStrokeDetected);
      expect(fast.bodyAltered).toBe(reference.bodyAltered);
      for (const a of fast.alpha) { if (a === 1) opaqueOutputPixels += 1; else if (a > 0) softOutputPixels += 1; }
      // The same inputs through the 1:1 replace (Ask removal) and the decontamination step alone.
      const replaced = bothPaths(() => replaceSubjectBackground(input));
      expect(Buffer.from(replaced.fast.rgba).equals(Buffer.from(replaced.reference.rgba)), `replace ${seed}`).toBe(true);
      expect(Buffer.from(replaced.fast.foreground).equals(Buffer.from(replaced.reference.foreground)), `replace fg ${seed}`).toBe(true);
      const cleaned = bothPaths(() => decontaminateSubjectForeground(input));
      expect(Buffer.from(cleaned.fast.foreground).equals(Buffer.from(cleaned.reference.foreground)), `decontaminate ${seed}`).toBe(true);
      compared += 1;
    }
    expect(compared).toBe(200);
    // Both fast branches are reached: the opaque single-encode and the soft-edge table encode.
    expect(opaqueOutputPixels).toBeGreaterThan(10_000);
    expect(softOutputPixels).toBeGreaterThan(1_000);
    console.log(`frameFast: 200 frames, ${opaqueOutputPixels} opaque and ${softOutputPixels} soft output pixels compared`);
  }, 120_000);
});
