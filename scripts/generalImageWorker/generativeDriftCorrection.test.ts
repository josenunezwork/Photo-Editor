import { describe, expect, it } from 'vitest';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';

const size = 200, lo = 60, hi = 140;
const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toByte = (value: number) => { const v = Math.max(0, Math.min(1, value)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); };
const gains = [1.06, 0.97, 1.02], offsets = [0.01, -0.004, 0.006];
const drift = (byte: number, channel: number) => toByte(gains[channel]! * toLinear(byte / 255) + offsets[channel]!);
const insideMask = (x: number, y: number) => x >= lo && x < hi && y >= lo && y < hi;
function image(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) bytes.set(pixel(x, y), (y * size + x) * 4);
  return bytes;
}
const source = image((x, y) => [40 + x % 50 * 3 + (y >> 2), 60 + y % 70 * 2, 90 + (x + y) % 40 * 3, 255]);
const mask = image((x, y) => [0, 0, 0, insideMask(x, y) ? 255 : 0]);
const drifted = (bytes: Uint8Array) => bytes.map((value, index) => index % 4 === 3 ? value : drift(value, index % 4));
// CIE76 through linear light, as the module measures it.
function deltaE(a: ArrayLike<number>, at: number, b: ArrayLike<number>, bt: number): number {
  const lab = (bytes: ArrayLike<number>, offset: number) => {
    const [r, g, bl] = [0, 1, 2].map(channel => toLinear(bytes[offset + channel]! / 255)) as [number, number, number];
    const f = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const fx = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * bl) / 0.95047), fy = f(0.2126729 * r + 0.7151522 * g + 0.072175 * bl), fz = f((0.0193339 * r + 0.119192 * g + 0.9503041 * bl) / 1.08883);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const p = lab(a, at), q = lab(b, bt);
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
}
function changedOutside(output: Uint8Array, candidate: Uint8Array): number {
  let changed = 0;
  for (let index = 0; index < output.length; index++) if (output[index] !== candidate[index] && !insideMask((index >> 2) % size, Math.floor((index >> 2) / size))) changed++;
  return changed;
}

describe('generative drift correction', () => {
  it('removes a global drift under the mask and leaves every outside byte as the candidate', () => {
    const candidate = drifted(source);
    const { pixels, measurements } = correctGenerativeDrift(source, candidate, mask, size, size);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    expect(measurements.driftCalibrationPixels).toBeGreaterThanOrEqual(5000);
    expect(measurements.driftDeltaEOutsideBefore).toBeGreaterThan(1.5);
    expect(measurements.driftDeltaEOutsideAfter).toBeLessThan(0.5);
    expect(changedOutside(pixels, candidate)).toBe(0);
    let worst = 0, changed = 0;
    for (let y = lo; y < hi; y++) for (let x = lo; x < hi; x++) {
      const offset = (y * size + x) * 4;
      worst = Math.max(worst, deltaE(pixels, offset, source, offset));
      if (pixels[offset] !== candidate[offset]) changed++;
    }
    expect(changed).toBeGreaterThan(0);
    expect(worst).toBeLessThan(1);
  });
  it('preserves an intended recolor of the whole mask, with and without drift around it', () => {
    const target = [40, 150, 210];
    const recolored = image((x, y) => insideMask(x, y) ? [...target, 255] : Array.from(source.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)));
    const exact = correctGenerativeDrift(source, recolored, mask, size, size);
    expect(exact.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.noGain);
    expect(Buffer.from(exact.pixels).equals(Buffer.from(recolored))).toBe(true);
    const { pixels, measurements } = correctGenerativeDrift(source, drifted(recolored), mask, size, size);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const center = (100 * size + 100) * 4;
    expect(deltaE(pixels, center, target, 0)).toBeLessThan(1.5);
    expect(deltaE(pixels, center, source, center)).toBeGreaterThan(20);
  });
  it('skips full-frame permission without touching a byte', () => {
    const candidate = drifted(source);
    const { pixels, measurements } = correctGenerativeDrift(source, candidate, null, size, size);
    expect(measurements).toEqual({ driftDeltaEOutsideBefore: 0, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 0, driftSkipCode: DRIFT_SKIP_CODE.noMask });
    expect(Buffer.from(pixels).equals(Buffer.from(candidate))).toBe(true);
  });
  it('excludes misregistered texture and skips when too little calibration evidence remains', () => {
    const stripes = image(x => x % 8 < 4 ? [40, 50, 60, 255] : [220, 210, 200, 255]);
    const shifted = drifted(image(x => (x + 4) % 8 < 4 ? [40, 50, 60, 255] : [220, 210, 200, 255]));
    const { pixels, measurements } = correctGenerativeDrift(stripes, shifted, mask, size, size);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.tooFewPixels);
    expect(measurements.driftCalibrationPixels).toBeLessThan(5000);
    expect(Buffer.from(pixels).equals(Buffer.from(shifted))).toBe(true);
  });
  it('keeps every byte under source alpha zero as the candidate, inside and outside the mask', () => {
    const holed = source.map((value, index) => index % 4 === 3 && (index >> 2) % 7 === 0 ? 0 : value);
    const candidate = drifted(holed);
    const { pixels, measurements } = correctGenerativeDrift(holed, candidate, mask, size, size);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    let hidden = 0, changedHidden = 0;
    for (let index = 0; index < holed.length; index += 4) if (holed[index + 3] === 0) {
      hidden++;
      for (let channel = 0; channel < 4; channel++) if (pixels[index + channel] !== candidate[index + channel]) changedHidden++;
    }
    expect(hidden).toBeGreaterThan(1000);
    expect(changedHidden).toBe(0);
  });
  it('reports the fit without changing a byte when asked to measure only', () => {
    const candidate = drifted(source);
    const { pixels, measurements } = correctGenerativeDrift(source, candidate, mask, size, size, { apply: false });
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.measuredOnly);
    expect(measurements.driftDeltaEOutsideAfter).toBeLessThan(measurements.driftDeltaEOutsideBefore - 0.5);
    expect(Buffer.from(pixels).equals(Buffer.from(candidate))).toBe(true);
  });
  it('fits drift on local means, so transport blur of fine texture neither reads as drift nor inflates contrast', () => {
    const textured = image((x, y) => { const v = 60 + x % 60 + y % 50 + ((x ^ y) & 1) * 40; return [v, v + 10, v - 20, 255]; });
    const blur = (bytes: Uint8Array) => image((x, y) => [0, 1, 2].map(channel => {
      let total = 0, count = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < size && yy < size) { total += bytes[(yy * size + xx) * 4 + channel]!; count++; } }
      return Math.round(total / count);
    }).concat(255));
    const softened = blur(textured), plain = correctGenerativeDrift(textured, softened, mask, size, size);
    expect(plain.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.noGain);
    expect(Buffer.from(plain.pixels).equals(Buffer.from(softened))).toBe(true);
    // A real drift under the same blur is removed without stretching the inside low band.
    const candidate = blur(drifted(textured)), { pixels, measurements } = correctGenerativeDrift(textured, candidate, mask, size, size);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const spread = (bytes: Uint8Array) => {
      const means: number[] = [];
      for (let y = lo + 4; y < hi - 4; y += 4) for (let x = lo + 4; x < hi - 4; x += 4) {
        let total = 0;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) total += bytes[((y + dy) * size + x + dx) * 4 + 1]!;
        means.push(total / 81);
      }
      const mean = means.reduce((a, b) => a + b) / means.length;
      return Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / means.length);
    };
    expect(spread(pixels) / spread(textured)).toBeGreaterThan(0.97);
    expect(spread(pixels) / spread(textured)).toBeLessThan(1.03);
  });
  it('rejects mismatched dimensions', () => {
    expect(() => correctGenerativeDrift(source, source.subarray(4), mask, size, size)).toThrow('dimensions');
  });

  it('never alters pixels inside a person mask even when overlapping the editable area', () => {
    const mildGains = [1.04, 0.98, 1.02];
    const mildDrifted = image((x, y) => {
      const o = (y * size + x) * 4;
      return [0, 1, 2].map(c => toByte(mildGains[c]! * toLinear(source[o + c]! / 255))).concat(255);
    });
    // Person mask overlaps the left half of the editable area (x 60..100, y 60..140).
    const personMask = new Uint8Array(size * size);
    for (let y = lo; y < hi; y++) for (let x = lo; x < 100; x++) personMask[y * size + x] = 1;
    const { pixels, measurements } = correctGenerativeDrift(source, mildDrifted, mask, size, size, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      personMasks: [personMask],
    });
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    let personChanged = 0, nonPersonChanged = 0;
    for (let y = lo; y < hi; y++) for (let x = lo; x < hi; x++) {
      const o = (y * size + x) * 4;
      const diff = pixels[o] !== mildDrifted[o] || pixels[o + 1] !== mildDrifted[o + 1] || pixels[o + 2] !== mildDrifted[o + 2];
      if (personMask[y * size + x]) { if (diff) personChanged++; }
      else if (diff) nonPersonChanged++;
    }
    expect(personChanged).toBe(0);
    expect(nonPersonChanged).toBeGreaterThan(0);
  });

  it('does not undo an intended recolor edit inside the area under ring-referenced drift limits', () => {
    // Repaint a locker area to royal blue against a varied-tone scene; test both clean ring and mild warm JPEG shift.
    const targetBlue = [35, 95, 205];
    const recolored = image((x, y) => insideMask(x, y) ? [...targetBlue, 255] : Array.from(source.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)));
    const ringOpts = { apply: true, ringOnly: true, maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL, maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma, maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE };

    const clean = correctGenerativeDrift(source, recolored, mask, size, size, ringOpts);
    expect(clean.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.noGain);
    expect(Buffer.from(clean.pixels).equals(Buffer.from(recolored))).toBe(true);

    const mildWarm = [1.05, 0.99, 0.96];
    const driftedRecolor = image((x, y) => {
      const o = (y * size + x) * 4;
      return [0, 1, 2].map(c => toByte(mildWarm[c]! * toLinear(recolored[o + c]! / 255))).concat(255);
    });
    const corrected = correctGenerativeDrift(source, driftedRecolor, mask, size, size, ringOpts);
    expect(corrected.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    const center = (100 * size + 100) * 4;
    expect(deltaE(corrected.pixels, center, targetBlue, 0)).toBeLessThan(1.5);
    expect(deltaE(corrected.pixels, center, source, center)).toBeGreaterThan(30);
  });

  it('skips drift correction when the boundary ring shift exceeds the low-frequency Lab exposure/WB envelope', () => {
    // Brightness lift of +18 sRGB (~7.5 L*, below STRUCTURE_DELTA_E = 12 so ring pixels calibrate, yet > maxDeltaL = 4).
    const bright = image((x, y) => {
      const o = (y * size + x) * 4;
      return [0, 1, 2].map(c => Math.min(255, source[o + c]! + 18)).concat(255);
    });
    const out = correctGenerativeDrift(source, bright, mask, size, size, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
    });
    expect(out.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.outOfBounds);
    expect(Buffer.from(out.pixels).equals(Buffer.from(bright))).toBe(true);
  });

  it('falls back to a bounded local colour shift on a uniform white background when ring drift exceeds the global envelope (T6 off-white rectangle)', () => {
    // Pure white studio backdrop [255, 255, 255] with a badge inside the mask; carrier returns warm off-white [244, 245, 238] (ΔE ~5.2, |Δb*| > 3.0).
    const whiteBg = image((x, y) => insideMask(x, y) ? [40, 80, 140, 255] : [255, 255, 255, 255]);
    const warmOffWhite = image(() => [244, 245, 238, 255]);
    const out = correctGenerativeDrift(whiteBg, warmOffWhite, mask, size, size, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
    });
    expect(out.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.localShift);
    expect(out.measurements.driftDeltaEOutsideBefore).toBeGreaterThan(4.0);
    expect(out.measurements.driftDeltaEOutsideAfter).toBeLessThan(0.5);
    expect(changedOutside(out.pixels, warmOffWhite)).toBe(0);
    const center = (100 * size + 100) * 4;
    expect(deltaE(out.pixels, center, [255, 255, 255], 0)).toBeLessThan(1.0);
  });

  it('refuses an unreconciled colour mismatch on a uniform background instead of pasting an uncorrected rectangle', () => {
    const whiteBg = image((x, y) => insideMask(x, y) ? [40, 80, 140, 255] : [255, 255, 255, 255]);
    // Case A: severe uniform shift (> 12 ΔE) that exceeds the bounded local colour shift envelope.
    const severeGray = image(() => [200, 200, 195, 255]);
    const severe = correctGenerativeDrift(whiteBg, severeGray, mask, size, size, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
    });
    expect(severe.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.uniformBoundaryRefused);

    // Case B: patchy non-uniform gradient on the ring that cannot be matched within maxAfterDeltaE.
    const patchy = image((x) => x < size / 2 ? [255, 255, 255, 255] : [235, 232, 224, 255]);
    const patchyOut = correctGenerativeDrift(whiteBg, patchy, mask, size, size, {
      apply: true,
      ringOnly: true,
      maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
      maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
      maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
    });
    expect(patchyOut.measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.uniformBoundaryRefused);
  });
});
