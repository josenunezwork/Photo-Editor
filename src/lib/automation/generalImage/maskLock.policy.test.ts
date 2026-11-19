import { describe, expect, it } from 'vitest';
import {
  BOUNDARY_DISCONTINUITY_DELTA_THRESHOLD,
  BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD,
  PIXEL_LOCK_INWARD_FEATHER_PX,
  GeneralImagePixelLockViolationError,
  compositeWithInwardMaskLock,
  detectBoundarySpillDiscontinuity,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
} from './pixelLock';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import { measureOutsideFeatherMaxDelta } from './areaEdit';
import { restoreGenerativeDetail } from '../../../../scripts/generalImageWorker/generativeDetailRestoration';

function makeRgba(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const at = (y * width + x) * 4;
      out[at] = r;
      out[at + 1] = g;
      out[at + 2] = b;
      out[at + 3] = a;
    }
  }
  return out;
}

function makeMaskRgba(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8Array {
  return makeRgba(width, height, (x, y) => (inside(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
}

describe('device-enforced pixel lock (guard on what a paid edit may change)', () => {
  it('computes an inward-only 2 px feather that is strictly 0 outside the region', () => {
    const width = 20;
    const height = 20;
    const mask = makeMaskRgba(width, height, (x, y) => x >= 6 && x < 14 && y >= 6 && y < 14);
    const weights = inwardFeatherWeights(mask, width, height, PIXEL_LOCK_INWARD_FEATHER_PX);

    expect(PIXEL_LOCK_INWARD_FEATHER_PX).toBe(2);
    // Outside region: strictly 0.
    expect(weights[5 * width + 10]).toBe(0);
    expect(weights[10 * width + 5]).toBe(0);
    // Distance 1 inside region: 1 / 3.
    expect(weights[6 * width + 10]).toBeCloseTo(1 / 3, 5);
    // Distance 2 inside region: 2 / 3.
    expect(weights[7 * width + 10]).toBeCloseTo(2 / 3, 5);
    // Distance >= 3 inside region: 1.
    expect(weights[9 * width + 10]).toBe(1);
  });

  it('restores the recorded keypad (Δ=114), nameplate (Δ=61) and sleeve (Δ=29) leaks to bit-exact 0/255 outside the mask', () => {
    const width = 120;
    const height = 80;
    // Pane aperture: x=30..70, y=18..62. Door frame, keypad, nameplate, and worker sleeve sit outside.
    const insidePane = (x: number, y: number) => x >= 30 && x < 70 && y >= 18 && y < 62;
    const isKeypad = (x: number, y: number) => x >= 22 && x < 29 && y >= 32 && y < 52;
    const isNameplate = (x: number, y: number) => x >= 42 && x < 58 && y >= 8 && y < 14;
    const isSleeve = (x: number, y: number) => x >= 82 && x < 110 && y >= 20 && y < 65;

    const source = makeRgba(width, height, (x, y) => {
      if (insidePane(x, y)) return [45, 50, 55, 255];
      if (isKeypad(x, y)) return [190, 190, 190, 255];
      if (isNameplate(x, y)) return [145, 145, 145, 255];
      if (isSleeve(x, y)) return [185, 178, 152, 255];
      return [72, 71, 68, 255];
    });
    const mask = makeMaskRgba(width, height, insidePane);

    // Candidate re-renders the pane interior AND leaks onto keypad (Δ=114), nameplate (Δ=61) and sleeve (Δ=29).
    const rawCandidate = new Uint8Array(source);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4;
        if (insidePane(x, y)) {
          rawCandidate[at] = 90;
          rawCandidate[at + 1] = 100;
          rawCandidate[at + 2] = 110;
        } else if (isKeypad(x, y)) {
          rawCandidate[at] = 190 - 114;
          rawCandidate[at + 1] = 190 - 114;
          rawCandidate[at + 2] = 190 - 114;
        } else if (isNameplate(x, y)) {
          rawCandidate[at] = 145 - 61;
          rawCandidate[at + 1] = 145 - 61;
          rawCandidate[at + 2] = 145 - 61;
        } else if (isSleeve(x, y)) {
          rawCandidate[at] = 185 - 29;
          rawCandidate[at + 1] = 178 - 29;
          rawCandidate[at + 2] = 152 - 29;
        }
      }
    }

    // Raw uncomposited output MUST fail the pre-offer pixel-lock verifier!
    const weights = inwardFeatherWeights(mask, width, height, PIXEL_LOCK_INWARD_FEATHER_PX);
    expect(() => verifyCandidatePixelLock(source, rawCandidate, weights)).toThrow(GeneralImagePixelLockViolationError);

    // Compositing through the inward 2 px feather restores all outside pixels to bit-exact source (0/255).
    const locked = compositeWithInwardMaskLock(source, rawCandidate, mask, width, height);
    expect(locked.rawOutsideMaxDelta).toBe(114);
    expect(locked.rawOutsideChangedPixels).toBeGreaterThan(0);
    expect(locked.outsideFeatherMaxDelta).toBe(0);
    expect(locked.outsideAreaChangedPixels).toBe(0);
    expect(measureOutsideFeatherMaxDelta(source, locked.pixels, locked.featherWeights)).toBe(0);
    expect(() => verifyCandidatePixelLock(source, locked.pixels, locked.featherWeights)).not.toThrow();

    // Even a single 1/255 tampered byte outside the mask must be rejected by the pre-offer guard.
    const tampered = new Uint8Array(locked.pixels);
    const sleevePixel = (30 * width + 90) * 4;
    tampered[sleevePixel] = (tampered[sleevePixel]! + 1) & 255;
    expect(() => verifyCandidatePixelLock(source, tampered, locked.featherWeights)).toThrow(GeneralImagePixelLockViolationError);
  });

  it('rejects a candidate whose inside edit depends on continuous spill across the region boundary', () => {
    const width = 96;
    const height = 96;
    const inside = (x: number, y: number) => x >= 24 && x < 72 && y >= 24 && y < 72;
    const source = makeRgba(width, height, () => [40, 44, 48, 255]);
    const mask = makeMaskRgba(width, height, inside);

    // Model paints a bright white object bridging smoothly across the right/bottom boundary (x=40..90, y=28..68),
    // so compositing back to source leaves a severe artificial cut right along the mask edge.
    const spillingCandidate = makeRgba(width, height, (x, y) => {
      if (x >= 40 && x < 90 && y >= 28 && y < 68) return [225, 225, 225, 255];
      return [40, 44, 48, 255];
    });

    const spill = detectBoundarySpillDiscontinuity(source, spillingCandidate, mask, width, height);
    expect(BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD).toBeGreaterThan(0);
    expect(BOUNDARY_DISCONTINUITY_DELTA_THRESHOLD).toBeGreaterThan(0);
    expect(spill.rejected).toBe(true);
    expect(spill.reason).toBe('boundary-spill-rejected');
    expect(spill.message).toBe(PIXEL_LOCK_COPY.boundarySpillRejected);
  });

  it('keeps a candidate usable after compositing when raw output drifted outside without bridging a cut across the boundary', () => {
    const width = 96;
    const height = 96;
    const inside = (x: number, y: number) => x >= 24 && x < 72 && y >= 24 && y < 72;
    // Pane interior is dark [40, 44, 48]; steel frame outside is [82, 80, 76].
    const source = makeRgba(width, height, (x, y) => (inside(x, y) ? [40, 44, 48, 255] : [82, 80, 76, 255]));
    const mask = makeMaskRgba(width, height, inside);

    // Model edits the pane interior AND causes mild carrier drift (+8/255) outside plus a remote keypad smudge far from the edge.
    const driftedCandidate = makeRgba(width, height, (x, y) => {
      if (inside(x, y)) return [68, 72, 78, 255];
      if (x >= 4 && x < 14 && y >= 30 && y < 50) return [180, 180, 180, 255]; // remote outside smudge
      return [90, 88, 84, 255]; // mild global drift
    });

    const spill = detectBoundarySpillDiscontinuity(source, driftedCandidate, mask, width, height);
    expect(spill.rejected).toBe(false);

    const locked = compositeWithInwardMaskLock(source, driftedCandidate, mask, width, height);
    expect(locked.outsideFeatherMaxDelta).toBe(0);
    expect(locked.outsideAreaChangedPixels).toBe(0);
    expect(locked.insideAreaChangedPixels).toBeGreaterThan(0);
  });

  it('ensures restoreGenerativeDetail never writes or retains any change outside the mask in any mode', () => {
    const width = 96;
    const height = 96;
    const inside = (x: number, y: number) => x >= 20 && x < 76 && y >= 20 && y < 76;
    const source = makeRgba(width, height, (x, y) => [
      50 + ((x * 7 + y * 3) % 60),
      60 + ((x * 5 + y * 11) % 60),
      70 + ((x * 13 + y * 5) % 60),
      255,
    ]);
    const mask = makeMaskRgba(width, height, inside);
    // Deliberately leak huge changes outside the mask in the input candidate.
    const leaked = makeRgba(width, height, (x, y) => (inside(x, y) ? [120, 140, 160, 255] : [250, 10, 250, 255]));

    for (const mode of ['local', 'structural', 'tone'] as const) {
      const restored = restoreGenerativeDetail(source, leaked, mask, width, height, mode);
      const weights = inwardFeatherWeights(mask, width, height, 0);
      expect(measureOutsideFeatherMaxDelta(source, restored.pixels, weights)).toBe(0);
    }
  });

  it('does not falsely reject a strictly in-mask edit whose bilinear/JPEG resampling blurs 1 px outside the boundary', () => {
    const width = 96;
    const height = 96;
    const inside = (x: number, y: number) => x >= 24 && x < 72 && y >= 24 && y < 72;
    const source = makeRgba(width, height, () => [60, 80, 110, 255]);
    const mask = makeMaskRgba(width, height, inside);

    // Paint bright red inside the mask and add a 1-px resampling halo just outside the mask edge,
    // leaving 2+ px outside identical to source (the exact pattern produced by full-frame JPEG carriers).
    const resampledInMask = makeRgba(width, height, (x, y) => {
      if (inside(x, y)) return [230, 20, 20, 255];
      if (x >= 23 && x <= 72 && y >= 23 && y <= 72) return [145, 50, 65, 255];
      return [60, 80, 110, 255];
    });

    const spill = detectBoundarySpillDiscontinuity(source, resampledInMask, mask, width, height);
    expect(spill.rejected).toBe(false);
  });

  it('measures boundary discontinuity on the composited result against the source’s own edge contrast there', () => {
    const width = 96;
    const height = 96;
    const inside = (x: number, y: number) => x >= 24 && x < 72 && y >= 24 && y < 72;
    // Source already has strong natural contrast at the boundary: dark interior [40, 44, 48] vs bright exterior [200, 200, 200] (srcSeam = 160).
    const source = makeRgba(width, height, (x, y) => (inside(x, y) ? [40, 44, 48, 255] : [200, 200, 200, 255]));
    const mask = makeMaskRgba(width, height, inside);

    // Even if raw candidate spilled a mid-tone [130, 130, 130] across the edge, locking back produces
    // composited edge contrast (200 - 70 = 130) that is LOWER than the source's own natural contrast (160).
    const acrossHighContrastEdge = makeRgba(width, height, (x, y) => (
      x >= 40 && x < 90 && y >= 28 && y < 68 ? [130, 130, 130, 255] : inside(x, y) ? [40, 44, 48, 255] : [200, 200, 200, 255]
    ));

    const spill = detectBoundarySpillDiscontinuity(source, acrossHighContrastEdge, mask, width, height);
    expect(spill.rejected).toBe(false);
  });
});
