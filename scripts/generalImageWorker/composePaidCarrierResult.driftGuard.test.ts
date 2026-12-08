import { describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';

// A carrier that recoloured the whole surround leaves no ring pixel agreeing with the source, so drift calibration
// fails. The drift it reports is then the pooled ring drift (it used to be 0, from an empty sample), and a regional
// patch whose pooled drift is over the composer's limit (6) is refused by the existing `drift` check.
const width = 384, height = 384;
const inMask = (x: number, y: number) => x >= 160 && x < 224 && y >= 160 && y < 224;
const mask = new Uint8Array(width * height * 4);
for (let y = 160; y < 224; y++) mask.fill(255, (y * width + 160) * 4, (y * width + 224) * 4);
function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(pixel(x, y).map(value => Math.max(0, Math.min(255, Math.round(value)))), (y * width + x) * 4);
  }
  return data;
}
const wood = (x: number, y: number) => 120 + 30 * Math.sin(x / 2.5 + y / 23) + 6 * Math.cos(y / 4);
const texture = (x: number, y: number) => [wood(x, y) + 30, wood(x, y), wood(x, y) - 30, 255] as const;
/** Textured surround with a white mark; the carrier fills the mark with the texture and shifts the surround. */
const source = raster((x, y) => inMask(x, y) ? [250, 250, 250, 255] : texture(x, y));
const carrier = (shift: (t: readonly number[]) => readonly number[]) => raster((x, y) => inMask(x, y) ? texture(x, y) : shift(texture(x, y)));
const blueCast = (amount: number) => carrier(t => [t[0]!, t[1]!, t[2]! + amount, 255]);
const flatSource = raster((x, y) => inMask(x, y) ? [40, 40, 40, 255] : [220, 220, 220, 255]);
const flatCarrier = (shift: number) => raster((x, y) => inMask(x, y) ? [220, 220, 220, 255] : [220 + shift, 220 + shift, 220 + shift, 255]);
const ringOptions = { apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS } as const;

function compose(frame: Uint8Array) {
  const checkTrace: Record<string, number | string> = {};
  try {
    // The composer zeroes its input frame: pass a copy.
    composePaidCarrierResult({ source, frame: frame.slice(), mask, width, height, target: { source, mask, width, height }, focus: null,
      fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.', checkTrace });
    return { refused: false, checkTrace };
  } catch { return { refused: true, checkTrace }; }
}

describe('drift calibration failure reports the pooled ring drift', () => {
  it('reports a textured surround recoloured past calibration as its pooled drift, never 0', () => {
    const { pixels, measurements } = correctGenerativeDrift(source, blueCast(27), mask, width, height, ringOptions);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.tooFewPixels);
    expect(measurements.driftCalibrationPixels).toBe(0);
    expect(measurements.driftDeltaEOutsideBefore).toBeGreaterThan(6);
    expect(measurements.driftDeltaEOutsideAfter).toBe(measurements.driftDeltaEOutsideBefore);
    expect(Buffer.from(pixels).equals(Buffer.from(blueCast(27)))).toBe(true);
  });

  it('reports a uniform surround shifted past the uniform-refusal ceiling (220 to 40) as its pooled drift', () => {
    const { measurements } = correctGenerativeDrift(flatSource, flatCarrier(-180), mask, width, height, ringOptions);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.tooFewPixels);
    expect(measurements.driftDeltaEOutsideAfter).toBeGreaterThan(40);
  });

  it('leaves every measurement unchanged when calibration succeeds, and the uniform refusal as it was', () => {
    // Values recorded on main (c78d42f33) for the same inputs.
    const cases: readonly (readonly [Uint8Array, Uint8Array, Record<string, number>])[] = [
      [source, blueCast(4), { driftDeltaEOutsideBefore: 2.26, driftDeltaEOutsideAfter: 0.01, driftCalibrationPixels: 55297, driftSkipCode: 0 }],
      [source, blueCast(15), { driftDeltaEOutsideBefore: 8.5, driftDeltaEOutsideAfter: 8.5, driftCalibrationPixels: 55297, driftSkipCode: 5 }],
      [source, carrier(t => [t[0]! + 6, t[1]! + 6, t[2]! + 6, 255]), { driftDeltaEOutsideBefore: 2.35, driftDeltaEOutsideAfter: 0.01, driftCalibrationPixels: 55297, driftSkipCode: 0 }],
      [flatSource, flatCarrier(-10), { driftDeltaEOutsideBefore: 3.56, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 60275, driftSkipCode: 6 }],
      [flatSource, flatCarrier(-60), { driftDeltaEOutsideBefore: 21.89, driftDeltaEOutsideAfter: 21.89, driftCalibrationPixels: 0, driftSkipCode: 7 }],
    ];
    for (const [from, to, expected] of cases) expect(correctGenerativeDrift(from, to, mask, width, height, ringOptions).measurements).toEqual(expected);
  });
});

describe('a regional patch that recoloured the whole surround', () => {
  it('is refused by the drift check (accepted before: every other check passes it)', () => {
    const verdict = compose(blueCast(27));
    expect(verdict.refused).toBe(true);
    expect(verdict.checkTrace.rejectedCheck).toBe('drift');
    expect(verdict.checkTrace).toMatchObject({ driftSkipCode: DRIFT_SKIP_CODE.tooFewPixels, driftCalibrationPixels: 0 });
    expect(verdict.checkTrace.driftDeltaEOutsideAfter).toBeGreaterThan(6);
  });

  it('still accepts the clean carrier (control)', () => {
    const verdict = compose(carrier(t => t));
    expect(verdict.refused).toBe(false);
    expect(verdict.checkTrace.rejectedCheck).toBeUndefined();
  });
});
