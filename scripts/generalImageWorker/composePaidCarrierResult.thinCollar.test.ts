import { describe, expect, it } from 'vitest';
import { composePaidCarrierResult } from './composePaidCarrierResult';

// A surgical repair with a protected surround and a thin unprotected collar (4 to 7 px) around a large mask. The
// collar holds 5000 or more pixels but every one of them sits within the 9x9 local mean's reach of the mask, so a
// pooled median over the collar is the edit bleeding out, not drift. With zero mean exterior drift and no agreeing
// collar pixel, main accepts it (skip 2, after 0); the pooled drift must not turn that into a `drift` refusal.
function thinCollarRepair(size: number, maskSide: number, collar: number) {
  const width = size, height = size, start = (size - maskSide) / 2, end = start + maskSide;
  const inMask = (x: number, y: number) => x >= start && x < end && y >= start && y < end;
  const inCollar = (x: number, y: number) => !inMask(x, y) && x >= start - collar && x < end + collar && y >= start - collar && y < end + collar;
  const source = new Uint8Array(width * height * 4), frame = new Uint8Array(width * height * 4), mask = new Uint8Array(width * height * 4);
  const core = new Uint8Array(width * height), protectedPixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, at = i * 4, base = 60 + ((x * 37 + y * 17) % 120);
    if (inMask(x, y)) { core[i] = 255; mask.fill(255, at, at + 4); source.set([15, 15, 15, 255], at); frame.set([235, 235, 235, 255], at); continue; }
    source.set([base, base + 10, base, 255], at);
    if (inCollar(x, y)) { const sign = ((x + y) & 1) === 0 ? 1 : -1; frame.set([base + 30 * sign, base + 10 - 31 * sign, base, 255], at); }
    else { protectedPixels[i] = 255; frame.set([base, base + 10, base, 255], at); }
  }
  const checkTrace: Record<string, number | string> = {};
  // The composer zeroes its input frame: pass a copy.
  const run = () => composePaidCarrierResult({ source, frame: frame.slice(), mask, width, height, target: { source, mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'surgical-repair',
    prompt: 'Repair the dark scratch.', softZone: { core, protectedPixels }, checkTrace });
  return { run, checkTrace };
}

describe('thin unprotected collar around a large mask', () => {
  it.each([
    [512, 400, 4],
    [512, 400, 6],
    [512, 400, 7],
    [768, 200, 7],
  ])('accepts a zero-mean-exterior-drift surgical repair (frame %i, mask %i, collar %i px) as main does', (size, maskSide, collar) => {
    const { run, checkTrace } = thinCollarRepair(size, maskSide, collar);
    expect(run).not.toThrow();
    expect(checkTrace).toMatchObject({ driftSkipCode: 2, driftDeltaEOutsideAfter: 0 });
  });

  it('still accepts the 8 px collar control', () => {
    const { run, checkTrace } = thinCollarRepair(512, 400, 8);
    expect(run).not.toThrow();
    expect(Number(checkTrace.driftDeltaEOutsideAfter)).toBeLessThanOrEqual(6);
  });
});
