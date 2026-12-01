import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { boundaryFluxPenalty, corroboratesBoundaryFlux, pickBoundaryFluxDraft, traceBoundaryFlux } from './boundaryFlux';

const width = 64, height = 64;
const roi = { x: 16, y: 16, width: 32, height: 32 };
const matte: ResolvedMatte = {
  roi, alpha: new Uint8Array(roi.width * roi.height).fill(255),
  band: new Uint8Array(roi.width * roi.height), reliable: true,
};

function raster(tone: (x: number, y: number) => number, stamp = false, opaque = true): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inside = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
      data.fill(stamp && inside ? 210 : tone(x, y), i, i + 3);
      data[i + 3] = opaque || inside ? 255 : 140;
    }
  }
  return { width, height, data };
}

describe('boundary flux', () => {
  it.each([
    { name: 'horizontal', coordinate: (_x: number, y: number) => y },
    { name: 'vertical', coordinate: (x: number, _y: number) => x },
    { name: 'diagonal', coordinate: (x: number, y: number) => y - x / 3 },
  ])('detects a displaced $name edge using the same exterior evidence for every draft', ({ coordinate }) => {
    const tone = (shift: number) => (x: number, y: number) => {
      const phase = ((coordinate(x, y) + shift) % 14 + 14) % 14;
      return phase < 7 ? 45 : 180;
    };
    const witnesses = traceBoundaryFlux(raster(tone(0), true), matte);
    expect(witnesses.length).toBeGreaterThanOrEqual(6);
    const continued = boundaryFluxPenalty(raster(tone(0)), witnesses);
    expect(boundaryFluxPenalty(raster(tone(3)), witnesses)).toBeGreaterThan(continued);
    expect(boundaryFluxPenalty(raster(() => 112), witnesses)).toBeGreaterThan(continued);
  });

  it('preserves existing ranking with flat context or non-opaque exterior flanks', () => {
    const flat = traceBoundaryFlux(raster(() => 48, true), matte);
    const translucent = traceBoundaryFlux(raster((_x, y) => y % 10 < 5 ? 48 : 166, true, false), matte);
    expect(flat).toHaveLength(0);
    expect(translucent).toHaveLength(0);
    expect(boundaryFluxPenalty(raster(() => 255), flat)).toBe(0);
  });

  it('requires agreement across the repair when a single side favours a different draft', () => {
    const stripe = (_x: number, y: number) => y % 14 < 7 ? 90 : 132;
    const witnesses = traceBoundaryFlux(raster(stripe, true), matte);
    const baseline = { raster: raster(() => 112), score: { compositeScore: 0.9 } };
    const leftOnly = { raster: raster((x, y) => x < width / 2 ? stripe(x, y) : 112), score: { compositeScore: 0.88 } };
    const continued = { raster: raster(stripe), score: { compositeScore: 0.88 } };
    const penalty = (candidate: typeof baseline) =>
      1 / candidate.score.compositeScore + boundaryFluxPenalty(candidate.raster, witnesses);
    expect(penalty(leftOnly)).toBeLessThan(penalty(baseline));
    expect(pickBoundaryFluxDraft(baseline, [baseline, leftOnly], witnesses)).toBe(baseline);
    expect(pickBoundaryFluxDraft(baseline, [baseline, continued], witnesses)).toBe(continued);
  });

  it('keeps the baseline when stronger breaks outweigh smaller improvements on a side', () => {
    const stripe = (_x: number, y: number) => y % 14 < 7 ? 90 : 132;
    const traces = traceBoundaryFlux(raster(stripe, true), matte);
    const witnesses = [0, 1].flatMap(face => traces.filter(witness => witness.face === face).slice(0, 4));
    expect(witnesses).toHaveLength(8);
    const baseline = { errors: witnesses.map(() => 24), meanError: 24, penalty: 0.6 };
    const challenger = {
      errors: [0, 0, 0, 0, 17, 17, 17, 43],
      meanError: 94 / 8,
      penalty: 0.3,
    };
    expect(corroboratesBoundaryFlux(witnesses, baseline, challenger)).toBe(false);
    expect(corroboratesBoundaryFlux(witnesses, baseline, { ...challenger, errors: challenger.errors.map(() => 0) })).toBe(true);
  });

  it('keeps the baseline when a bilateral improvement still leaves a large discontinuity', () => {
    const stripe = (_x: number, y: number) => y % 14 < 7 ? 90 : 132;
    const witnesses = traceBoundaryFlux(raster(stripe, true), matte);
    const measurement = (error: number) => ({
      errors: witnesses.map(() => error), meanError: error, penalty: 0.55 * error / 22,
    });
    expect(corroboratesBoundaryFlux(witnesses, measurement(38), measurement(22))).toBe(false);
    expect(corroboratesBoundaryFlux(witnesses, measurement(38), measurement(8))).toBe(true);
  });

  it('keeps the baseline when both sides agree only on weak contrast', () => {
    const stripe = (_x: number, y: number) => y % 14 < 7 ? 105 : 123;
    const witnesses = traceBoundaryFlux(raster(stripe, true), matte);
    expect(witnesses.length).toBeGreaterThanOrEqual(6);
    const baseline = { raster: raster(() => 114), score: { compositeScore: 0.9 } };
    const continued = { raster: raster(stripe), score: { compositeScore: 0.88 } };
    const penalty = (candidate: typeof baseline) =>
      1 / candidate.score.compositeScore + boundaryFluxPenalty(candidate.raster, witnesses);
    expect(penalty(continued)).toBeLessThan(penalty(baseline));
    expect(pickBoundaryFluxDraft(baseline, [baseline, continued], witnesses)).toBe(baseline);
  });
});
