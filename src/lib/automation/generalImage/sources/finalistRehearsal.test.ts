import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import {
  buildRehearsalDecoy, decideRehearsal, REHEARSAL_HOLE_GREY, rehearsalTruthError, selectRehearsalWindows,
} from './finalistRehearsal';

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const gaussian = (next: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-12, next()))) * Math.cos(2 * Math.PI * next());

function raster(width: number, height: number, value: (x: number, y: number) => number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(255, Math.round(value(x, y))));
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const roi = { x: 100, y: 80, width: 48, height: 32 };
const alpha = Uint8Array.from({ length: roi.width * roi.height }, (_, i) => {
  const x = i % roi.width, y = Math.floor(i / roi.width);
  return x >= 4 && x < 44 && y >= 4 && y < 28 ? 255 : 0;
});
const band = computeRing(alpha, roi.width, roi.height, 4);

describe('selectRehearsalWindows', () => {
  const flat = raster(320, 240, () => 120);
  const base = { raster: flat, roi, alpha, band, targets: [{ roi, alpha }], ringMeanRgb: [120, 120, 120] as const, bandGradMed: 0, bandPx: 4 };

  it('takes the nearest two same-surface windows in a fixed order', () => {
    const { windows, tries } = selectRehearsalWindows(base);
    expect(windows.map(w => [w.direction, w.roi.x, w.roi.y])).toEqual([['n', 100, 40], ['s', 100, 120]]);
    expect(tries).toHaveLength(2);
  });

  it('refuses windows outside the frame, on grounded marks, on a person, and outside permission', () => {
    const edge = selectRehearsalWindows({ ...base, roi: { ...roi, x: 2, y: 2 } });
    expect(edge.tries.find(t => t.direction === 'n')!.verdict).toBe('frame');
    expect(edge.tries.find(t => t.direction === 'w')!.verdict).toBe('frame');
    const grounded = selectRehearsalWindows({ ...base, groundedBoxes: [{ x: 120, y: 50, width: 4, height: 4 }] });
    expect(grounded.tries[0]).toEqual({ direction: 'n', verdict: 'overlap' });
    const person = new Uint8Array(320 * 240);
    person[130 * 320 + 120] = 255;
    expect(selectRehearsalWindows({ ...base, personMask: person }).tries[1]).toEqual({ direction: 's', verdict: 'overlap' });
    expect(selectRehearsalWindows({ ...base, personMask: new Uint8Array(10) }).windows).toHaveLength(0);
    const permission = new Uint8Array(320 * 240).fill(255);
    permission.fill(0, 0, 80 * 320);
    const permitted = selectRehearsalWindows({ ...base, userPermissionMask: { alpha: permission, size: { width: 320, height: 240 } } });
    expect(permitted.tries[0]).toEqual({ direction: 'n', verdict: 'overlap' });
    expect(permitted.windows.map(w => w.direction)).toEqual(['s', 'w']);
  });

  it('refuses a ring of another colour or texture', () => {
    const twoTone = raster(320, 240, (_x, y) => (y < 75 ? 60 : 120));
    expect(selectRehearsalWindows({ ...base, raster: twoTone }).tries[0]).toEqual({ direction: 'n', verdict: 'ring' });
    const next = rng(3);
    const noisyBelow = raster(320, 240, (_x, y) => 120 + (y >= 115 ? 20 * gaussian(next) : 0));
    expect(selectRehearsalWindows({ ...base, raster: noisyBelow }).tries[1]).toEqual({ direction: 's', verdict: 'gradient' });
  });
});

describe('buildRehearsalDecoy', () => {
  it('greys every hole and leaves the rest and the source untouched', () => {
    const source = raster(320, 240, x => x / 2);
    const decoy = buildRehearsalDecoy(source, [{ roi, alpha }]);
    const inside = ((roi.y + 10) * 320 + roi.x + 10) * 4, outside = ((roi.y + 1) * 320 + roi.x + 1) * 4;
    expect([...decoy.data.subarray(inside, inside + 4)]).toEqual([REHEARSAL_HOLE_GREY, REHEARSAL_HOLE_GREY, REHEARSAL_HOLE_GREY, 255]);
    expect(decoy.data[outside]).toBe(source.data[outside]);
    expect(source.data[inside]).not.toBe(REHEARSAL_HOLE_GREY);
  });
});

describe('rehearsalTruthError', () => {
  it('prefers a same-sigma texture with correct shading over a flat fill (the sqrt(2) sigma case)', () => {
    const sigma = 8;
    const truthNoise = rng(1), fillNoise = rng(2);
    const shade = (x: number) => 80 + x / 4;
    const truth = raster(320, 240, x => shade(x) + sigma * gaussian(truthNoise));
    const paint = (value: (x: number, y: number) => number) => {
      const data = truth.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (!alpha[i]) continue;
        const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
        const v = Math.max(0, Math.min(255, Math.round(value(x, y))));
        data.set([v, v, v], (y * 320 + x) * 4);
      }
      return { ...truth, data };
    };
    const flatFill = paint(shade);
    const texture = paint(x => shade(x) + sigma * gaussian(fillNoise));
    // Plain MAE prefers the flat fill: about 0.8 sigma against about 1.13 sigma.
    const mae = (draft: Raster) => {
      let sum = 0, n = 0;
      for (let i = 0; i < alpha.length; i++) {
        if (!alpha[i]) continue;
        const o = ((roi.y + Math.floor(i / roi.width)) * 320 + roi.x + i % roi.width) * 4;
        sum += Math.abs(draft.data[o]! - truth.data[o]!); n++;
      }
      return sum / n;
    };
    expect(mae(flatFill)).toBeLessThan(mae(texture));
    const flatError = rehearsalTruthError(flatFill, truth, roi, alpha);
    const textureError = rehearsalTruthError(texture, truth, roi, alpha);
    expect(textureError).toBeLessThan(flatError);
    expect(textureError).toBeLessThan(3);
    // Wrong shading under the right texture still costs the low-pass term (the box reaches the true ring at the edge).
    const shifted = paint(x => shade(x) + 12 + sigma * gaussian(rng(2)));
    expect(rehearsalTruthError(shifted, truth, roi, alpha)).toBeGreaterThan(textureError + 6);
    expect(rehearsalTruthError(truth, truth, roi, alpha)).toBe(0);
  });
});

describe('decideRehearsal', () => {
  it('needs two windows, every-window agreement and the margin', () => {
    expect(decideRehearsal([6, 6], [2, 2])).toBe('challenger');
    expect(decideRehearsal([2, 2], [6, 6])).toBe('leader');
    expect(decideRehearsal([6], [2])).toBeNull();
    expect(decideRehearsal([6, 2], [2, 3])).toBeNull();
    expect(decideRehearsal([3, 3], [1.5, 1.5])).toBeNull();
    expect(decideRehearsal([20, 20], [16, 16])).toBeNull();
    expect(decideRehearsal([20, 20], [14.9, 14.9])).toBe('challenger');
    expect(decideRehearsal([NaN, 2], [1, 1])).toBeNull();
  });
});
