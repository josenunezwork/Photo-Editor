import { expect, it, vi } from 'vitest';
import type { Raster } from '../layerProgramTypes';
import { scoreLayerCandidate } from '../measuredVerification';
import * as measuredVerification from '../measuredVerification';
import * as hallucination from '../generativeHallucination';
import { measuredRemovalNeedsPaidPatch, measureRetainedMarkContour, paidPatchWins } from './paidPatchCompetition';

const width = 64, height = 64;
const roi = { x: 0, y: 0, width, height };
const core = new Uint8Array(width * height);
const alpha = new Uint8Array(core.length);
for (let y = 22; y < 42; y++) core.fill(255, y * width + 22, y * width + 42);
for (let y = 18; y < 46; y++) alpha.fill(255, y * width + 18, y * width + 46);
const band = alpha.map((a, i) => a && !core[i] ? 255 : 0);

function raster(pixel: (x: number, y: number, i: number) => readonly number[]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < core.length; i++) data.set([...pixel(i % width, Math.floor(i / width), i), 255], i * 4);
  return { width, height, data };
}

it('keeps clean local texture when a flat pink patch replaces it and the old ring is covered', async () => {
  const louver = (y: number) => Array<number>(3).fill(Math.round(135 + 28 * Math.sin(y * Math.PI / 5)));
  const before = raster((_, y, i) => core[i] ? [215, 20, 30] : louver(y));
  const incumbent = raster((_, y) => louver(y));
  const paid = raster((_, y, i) => alpha[i] ? [168, 108, 108] : louver(y));
  const preferPaid = vi.fn()
    .mockResolvedValueOnce({ winner: 'B', ranking: ['B', 'A'], reason: 'Smooth.', defectBox: null })
    .mockResolvedValueOnce({ winner: 'A', ranking: ['A', 'B'], reason: 'Smooth.', defectBox: null });
  await expect(paidPatchWins({ before, incumbent, paid, matte: { roi, alpha, band, reliable: true }, core,
    layerId: 'mark', intent: 'Remove the mark.', rank: preferPaid, signal: new AbortController().signal }))
    .resolves.toEqual({ winner: 'local', rankCalls: 0 });
  expect(preferPaid).not.toHaveBeenCalled();
});

it('does not escalate clean truth next to a real seam even when the donor refused', () => {
  const clean = raster(x => Array<number>(3).fill(x === 20 ? 25 : 140));
  const before = raster((x, _, i) => core[i] ? [215, 20, 30] : Array<number>(3).fill(x === 20 ? 25 : 140));
  const score = scoreLayerCandidate({ kind: 'removal', before, after: clean, matte: { roi, alpha: core, band, reliable: true } });
  expect(score.ringMatch!.gradientRatioError).toBeGreaterThan(0.45);
  expect(measuredRemovalNeedsPaidPatch(score, measureRetainedMarkContour(before, clean, core), true)).toBe(false);
});


it('rejects a paid patch that erases detail visible through a mark', async () => {
  const mark = new Uint8Array(width * height);
  for (let y = 29; y < 35; y++) mark.fill(255, y * width + 29, y * width + 35);
  const before = raster((x, y, i) => {
    const tone = x >= 31 && x < 33 && y >= 31 && y < 33 ? 160 : mark[i] ? 220 : 100;
    return [tone, tone, tone];
  });
  const paid = raster((_, __, i) => mark[i] ? [220, 220, 220] : [100, 100, 100]);
  const incumbent = raster(() => [100, 100, 100]);
  const matte = { roi, alpha, band, reliable: true };
  const landmark = { x: 28, y: 28, width: 8, height: 8 };
  expect(measureRetainedMarkContour(before, paid, mark)).toBeNull();
  expect(hallucination.measureGenerativeHallucination(before, paid, alpha, [landmark]))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 0 });
  expect(hallucination.measureGenerativeHallucination(before, paid, alpha, [landmark], mark))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });

  // Isolate the landmark veto from independent removal-quality gates.
  const score = scoreLayerCandidate({ kind: 'removal', before, after: paid, matte });
  if (!score.ringMatch) throw new Error('Expected removal ring measurements.');
  const scoreSpy = vi.spyOn(measuredVerification, 'scoreLayerCandidate').mockReturnValue({
    ...score, passedHardChecks: true, compositeScore: 1,
    ringMatch: { ...score.ringMatch, ringPixels: 100, chromaResidual: 0, gradientRatioError: 0 },
  });
  const regressionSpy = vi.spyOn(measuredVerification, 'measureMarkRemovalRegression').mockReturnValue(null);
  const guardSpy = vi.spyOn(hallucination, 'measureGenerativeHallucination');
  const rank = vi.fn()
    .mockResolvedValueOnce({ winner: 'B', ranking: ['B', 'A'], reason: 'Clear.', defectBox: null })
    .mockResolvedValueOnce({ winner: 'A', ranking: ['A', 'B'], reason: 'Clear.', defectBox: null });
  try {
    await expect(paidPatchWins({ before, incumbent, paid, matte, core: mark, layerId: 'mark',
      intent: 'Remove the mark.', landmarks: [landmark], rank, signal: new AbortController().signal }))
      .resolves.toEqual({ winner: 'local', rankCalls: 0 });
    expect(guardSpy).toHaveBeenCalledTimes(1);
    expect(guardSpy.mock.results[0]?.value).toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
    expect(rank).not.toHaveBeenCalled();
  } finally {
    scoreSpy.mockRestore();
    regressionSpy.mockRestore();
    guardSpy.mockRestore();
  }
});
