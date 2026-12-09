import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { measureDraftContinuity, measurePhysicalDraftFeatures } from './physicalDraftFeatures';

const SIZE = 128;
const ROI = { x: 32, y: 32, width: 64, height: 64 };
const inMark = (x: number, y: number) => x >= 52 && x < 76 && y >= 52 && y < 76;
/** Vertical stripes of period 6: a textured surround a flat fill cannot continue. */
const stripe = (x: number) => (Math.floor(x / 3) % 2 ? 170 : 130);

/** `interior` paints the mark square: 'mark' a dark X, 'clean' the stripes, a number a flat grey. */
function wall(interior: 'mark' | 'clean' | number): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let value = stripe(x);
      if (inMark(x, y)) {
        if (interior === 'mark') value = Math.abs((x - 52) - (y - 52)) < 3 || Math.abs((x - 52) + (y - 52) - 23) < 3 ? 20 : 240;
        else if (typeof interior === 'number') value = interior;
      }
      data.set([value, value, value, 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function matte(): ResolvedMatte {
  const alpha = new Uint8Array(ROI.width * ROI.height), band = new Uint8Array(ROI.width * ROI.height);
  for (let y = 0; y < ROI.height; y++) {
    for (let x = 0; x < ROI.width; x++) {
      const px = x + ROI.x, py = y + ROI.y;
      if (inMark(px, py)) alpha[y * ROI.width + x] = 255;
      else if (px >= 44 && px < 84 && py >= 44 && py < 84) band[y * ROI.width + x] = 255;
    }
  }
  return { roi: ROI, alpha, band, reliable: true, edge: 'bounded' };
}

const before = wall('mark');
const score = (after: Raster) => scoreLayerCandidate({ kind: 'removal', before, after, matte: matte() });

describe('measureDraftContinuity', () => {
  it('reads a ghost of the mark, a flat fill and a continued texture apart', () => {
    const ghost = wall('mark'), flat = wall(150), clean = wall('clean');
    // Keep the ghost changed by a constant so it is still a draft, but with the mark's structure.
    for (let i = 0; i < ghost.data.length; i += 4) {
      const p = i / 4, x = p % SIZE, y = Math.floor(p / SIZE);
      if (inMark(x, y)) for (let c = 0; c < 3; c++) ghost.data[i + c] = Math.round(150 + (ghost.data[i + c]! - 150) / 3);
    }
    const [g, f, c] = [ghost, flat, clean].map(after => measureDraftContinuity(before, after, matte()));
    expect(g!.residualMarkCorrelation).toBeGreaterThan(0.9);
    expect(Math.abs(c!.residualMarkCorrelation)).toBeLessThan(0.3);
    expect(Math.abs(f!.residualMarkCorrelation)).toBeLessThan(0.2);
    // Flat fill loses the stripes; the continued texture keeps their strength.
    expect(f!.textureLogRatio).toBeLessThan(-2);
    expect(Math.abs(c!.textureLogRatio)).toBeLessThan(0.5);
    expect(c!.interiorLumaShift).toBeLessThan(3);
    expect(c!.edgeStepExcess).toBeLessThan(f!.edgeStepExcess + 1e-9);
    expect(g!.interiorChange).toBeGreaterThan(0);
  });
});

describe('measurePhysicalDraftFeatures', () => {
  const drafts = [wall(90), wall('clean'), wall(150)];
  const inputs = drafts.map(raster => ({ raster, score: score(raster) }));

  it('reports one feature row per draft and leads with the lowest penalty in the ranked pool', () => {
    const set = measurePhysicalDraftFeatures(before, matte(), inputs, 0);
    expect(set.drafts).toHaveLength(3);
    const penalties = set.drafts.map(draft => draft.penalty);
    const lowest = penalties.indexOf(Math.min(...penalties));
    expect(set.leader).toBe(lowest);
    expect(set.drafts.filter(draft => draft.baseline)).toHaveLength(1);
    for (const draft of set.drafts) {
      expect(draft.penalty).toBeGreaterThanOrEqual(draft.basePenalty);
      expect(draft.compositeScore).toBeGreaterThan(0);
      expect(draft.axes.length).toBeGreaterThanOrEqual(5);
    }
    // The continued texture is the better removal on this wall.
    expect(set.drafts[1]!.basePenalty).toBeLessThan(set.drafts[0]!.basePenalty);
  });

  it('never leads with or measures against a draft added after ranking', () => {
    const all = measurePhysicalDraftFeatures(before, matte(), inputs, 0);
    const leader = all.leader!;
    const withheld = inputs.map((input, i) => ({ ...input, ranked: i !== leader }));
    const set = measurePhysicalDraftFeatures(before, matte(), withheld, 0);
    expect(set.leader).not.toBe(leader);
    expect(set.drafts[leader]!.baseline).toBe(false);
    // Its own measurements do not depend on whether it was ranked.
    expect(set.drafts[leader]!.compositeScore).toBe(all.drafts[leader]!.compositeScore);
    expect(set.drafts[leader]!.continuity).toEqual(all.drafts[leader]!.continuity);
  });

  it('picks the measured baseline among drafts that passed hard checks', () => {
    const failing = inputs.map((input, i) => i === 1
      ? { ...input, score: { ...input.score, passedHardChecks: false } } : input);
    const set = measurePhysicalDraftFeatures(before, matte(), failing, 0);
    expect(set.drafts[1]!.baseline).toBe(false);
    expect(set.leader).not.toBe(1);
  });

  it('returns no leader when nothing was ranked', () => {
    const set = measurePhysicalDraftFeatures(before, matte(), inputs.map(input => ({ ...input, ranked: false })), 0);
    expect(set.leader).toBeNull();
    expect(set.drafts).toHaveLength(3);
  });
});
