import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  ABSOLUTE_CHROMA_SEAM_REASON, measureRemovalDraftDefects, shouldEscalateRemoval, type RemovalDraftDefectWitness,
} from './removalFloorTrigger';

const W = 96, H = 72;

function raster(pixel: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = pixel(x, y);
    data.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

const inMark = (x: number, y: number) => x >= 36 && x < 60 && y >= 26 && y < 46;
const alpha = new Uint8Array(W * H);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inMark(x, y)) alpha[y * W + x] = 255;
const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
/** A quiet surface: chroma floor ~2.33, so the relative bar (1.8x floor + 3) sits near 7.2. */
const surface = (x: number, y: number) => [120 + ((x * 7 + y * 3) % 5), 130 + ((x + y * 5) % 4), 140] as const;
const before = raster((x, y) => (inMark(x, y) ? [20, 20, 200] : surface(x, y)));
/** The surface continued through the mark with its fill shifted toward red and away from blue by `shift` levels. */
const tinted = (shift: number) => measureRemovalDraftDefects({ before, matte, draft: raster((x, y) => {
  const [r, g, b] = surface(x, y);
  return inMark(x, y) ? [r + shift, g, b - shift] : [r, g, b];
}) });

describe('shouldEscalateRemoval absolute chroma-seam reason', () => {
  it('a perfect fill is clean on every reason', () => {
    const witness = tinted(0);
    expect(witness.defect).toBe(false);
    expect(witness.chromaSeamAbsolute).toBeUndefined();
    expect(shouldEscalateRemoval(witness)).toEqual({ escalate: false, reason: 'clean-local-draft' });
  });

  it('flags a coloured seam (step ~4.1-4.7) that every other reason reads as clean, as its own kind', () => {
    for (const shift of [5, 6]) {
      const witness = tinted(shift);
      expect(witness.defect).toBe(true);
      expect(witness.kinds).toEqual([ABSOLUTE_CHROMA_SEAM_REASON]);
      expect(witness.scores.chromaSeamStep).toBeGreaterThanOrEqual(2.91);
      expect(witness.scores.chromaSeamStep).toBeLessThan(1.8 * witness.scores.chromaSeamFloor + 3);
      const decision = shouldEscalateRemoval(witness);
      expect(decision.escalate).toBe(true);
      expect(decision.reason).toMatch(new RegExp(`^${ABSOLUTE_CHROMA_SEAM_REASON} [\\d.]+ >= 2\\.91 \\(floor [\\d.]+ x 1\\.5\\)$`));
    }
  });

  it('leaves a fainter seam clean: under 2.91 (step ~2.7), or under 1.5x the surround floor (step ~3.1 on floor ~2.33)', () => {
    for (const shift of [2, 3]) {
      const witness = tinted(shift);
      expect(witness.scores.chromaSeamStep).toBeGreaterThan(2.6);
      expect(witness.scores.chromaSeamStep).toBeLessThan(1.5 * witness.scores.chromaSeamFloor);
      expect(witness.kinds).toEqual([]);
      expect(shouldEscalateRemoval(witness)).toEqual({ escalate: false, reason: 'clean-local-draft' });
    }
  });

  it('never adds the kind beside another kind, so a draft that already escalates keeps its reason byte-identical', () => {
    const clean = tinted(0);
    const flagged: RemovalDraftDefectWitness = { ...clean, defect: true, kinds: ['halo'],
      scores: { ...clean.scores, chromaSeamStep: 5, haloFraction: 0.5 }, chromaSeamAbsolute: { step: 5, floor: 1 } };
    expect(shouldEscalateRemoval(flagged)).toEqual({ escalate: true, reason: 'halo 50% of edge pixels' });
    // The decision reads the kind, not the step score: a high score without the kind stays clean.
    const scoreOnly: RemovalDraftDefectWitness = { ...clean, scores: { ...clean.scores, chromaSeamStep: 9 } };
    expect(shouldEscalateRemoval(scoreOnly)).toEqual({ escalate: false, reason: 'clean-local-draft' });
  });
});
