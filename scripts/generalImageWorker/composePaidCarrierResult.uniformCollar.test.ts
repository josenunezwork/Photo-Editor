import { describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';

// A surgical repair on a plain studio backdrop: protected surround, an unprotected collar around a large mask, and a
// changed mask interior. The collar re-renders its grain (every pixel differs by more than the per-pixel structure
// limit, so calibration fails) with zero mean change. Pool pixels within the 9x9 local mean's reach of the mask see
// the edit; when they are the pool's majority the pooled median reads the edit as drift, while the pool pixels beyond
// that reach agree with the source.
function uniformCollarRepair(size: number, maskSide: number, collar: number, collarShift = 0) {
  const width = size, height = size, start = (size - maskSide) / 2, end = start + maskSide;
  const inMask = (x: number, y: number) => x >= start && x < end && y >= start && y < end;
  const inCollar = (x: number, y: number) => !inMask(x, y) && x >= start - collar && x < end + collar && y >= start - collar && y < end + collar;
  const source = new Uint8Array(width * height * 4), frame = new Uint8Array(width * height * 4), mask = new Uint8Array(width * height * 4);
  const core = new Uint8Array(width * height), protectedPixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, at = i * 4;
    if (inMask(x, y)) { core[i] = 255; mask.fill(255, at, at + 4); source.set([40, 40, 40, 255], at); frame.set([200, 200, 200, 255], at); continue; }
    source.set([200, 202, 205, 255], at);
    if (inCollar(x, y)) {
      const sign = ((x + y) & 1) === 0 ? 1 : -1;
      frame.set([200 + 30 * sign + collarShift, 202 - 30 * sign + collarShift, 205 + collarShift, 255], at);
    } else { protectedPixels[i] = 255; frame.set([200, 202, 205, 255], at); }
  }
  const checkTrace: Record<string, number | string> = {};
  // The composer zeroes its input frame: pass a copy.
  const run = () => composePaidCarrierResult({ source, frame: frame.slice(), mask, width, height, target: { source, mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'surgical-repair',
    prompt: 'Repair the dark scratch.', softZone: { core, protectedPixels }, checkTrace });
  return { run, checkTrace };
}

describe('uniform backdrop refusal after failed calibration reads the pixels beyond the local mean reach', () => {
  it.each([
    [768, 600, 7],
    [1024, 800, 6],
  ])('accepts a thin re-grained collar whose far pixels agree (frame %i, mask %i, collar %i px)', (size, maskSide, collar) => {
    const { run, checkTrace } = uniformCollarRepair(size, maskSide, collar);
    expect(run).not.toThrow();
    expect(checkTrace.rejectedCheck).toBeUndefined();
    expect(checkTrace.driftSkipCode).toBe(2);
    expect(Number(checkTrace.driftCalibrationPixels)).toBeLessThan(5000);
    expect(Number(checkTrace.driftDeltaEOutsideAfter)).toBeLessThanOrEqual(2.5);
  });

  it('still refuses a uniformly shifted surround with 5000 or more far pixels', () => {
    const { run, checkTrace } = uniformCollarRepair(768, 600, 12, 12);
    expect(run).toThrow(/surrounding tone/);
    expect(checkTrace).toMatchObject({ driftSkipCode: 7, rejectedCheck: 'drift' });
    expect(Number(checkTrace.driftCalibrationPixels)).toBeLessThan(5000);
  });

  it('keeps the refusal when fewer than 5000 far pixels exist', () => {
    const { run, checkTrace } = uniformCollarRepair(512, 400, 7);
    expect(run).toThrow(/surrounding tone/);
    expect(checkTrace).toMatchObject({ driftSkipCode: 7, rejectedCheck: 'drift', driftDeltaEOutsideAfter: 6.41 });
  });
});
