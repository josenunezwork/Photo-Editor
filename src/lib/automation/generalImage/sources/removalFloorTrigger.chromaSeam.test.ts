import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  ABSOLUTE_CHROMA_SEAM_REASON, measureRemovalDraftDefects, shouldEscalateRemoval, WITNESS_ABSOLUTE_CHROMA_SEAM,
  type RemovalDraftDefectWitness,
} from './removalFloorTrigger';

const W = 96, H = 72;

function raster(pixel: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const o = (y * W + x) * 4;
    const [r, g, b] = pixel(x, y);
    data.set([r, g, b, 255], o);
  }
  return { width: W, height: H, data };
}

const inMark = (x: number, y: number) => x >= 36 && x < 60 && y >= 26 && y < 46;
const alpha = new Uint8Array(W * H);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inMark(x, y)) alpha[y * W + x] = 255;
const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
const surface = (x: number, y: number) => [120 + ((x * 7 + y * 3) % 5), 130 + ((x + y * 5) % 4), 140] as const;
const before = raster((x, y) => (inMark(x, y) ? [20, 20, 200] : surface(x, y)));
/** A perfect local draft: the surface continued through the mark. Every existing witness reason reads clean on it. */
const cleanWitness = measureRemovalDraftDefects({ before, draft: raster(surface), matte });

/** The clean read with only its (a*, b*) seam step replaced. */
const withChromaSeam = (step: number, floor = 2): RemovalDraftDefectWitness =>
  ({ ...cleanWitness, scores: { ...cleanWitness.scores, chromaSeamStep: step, chromaSeamFloor: floor } });

describe('shouldEscalateRemoval absolute chroma-seam reason', () => {
  it('starts from a draft that is clean on every existing reason', () => {
    expect(cleanWitness.defect).toBe(false);
    expect(cleanWitness.kinds).toEqual([]);
    expect(cleanWitness.scores.chromaSeamStep).toBeLessThan(WITNESS_ABSOLUTE_CHROMA_SEAM);
    expect(shouldEscalateRemoval(cleanWitness)).toEqual({ escalate: false, reason: 'clean-local-draft' });
  });

  it('escalates a witness-clean draft whose chroma seam step is 3.0, naming the reason', () => {
    const decision = shouldEscalateRemoval(withChromaSeam(3));
    expect(decision.escalate).toBe(true);
    expect(decision.reason).toBe(`${ABSOLUTE_CHROMA_SEAM_REASON} 3 >= 2.91 (floor 2 x 1.3)`);
  });

  it('stays clean when the step does not clear 1.3x the surround floor (colour grain reads its own floor)', () => {
    expect(shouldEscalateRemoval(withChromaSeam(3, 2.4))).toEqual({ escalate: false, reason: 'clean-local-draft' });
    expect(shouldEscalateRemoval(withChromaSeam(4.56, 4.92))).toEqual({ escalate: false, reason: 'clean-local-draft' });
    expect(shouldEscalateRemoval(withChromaSeam(3.12, 2.4)).escalate).toBe(true);
  });

  it('escalates at the bar itself and stays clean just under it', () => {
    expect(shouldEscalateRemoval(withChromaSeam(2.91)).escalate).toBe(true);
    expect(shouldEscalateRemoval(withChromaSeam(2.9099))).toEqual({ escalate: false, reason: 'clean-local-draft' });
  });

  it('leaves a chroma seam step of 2.8 clean', () => {
    expect(shouldEscalateRemoval(withChromaSeam(2.8))).toEqual({ escalate: false, reason: 'clean-local-draft' });
  });

  it('keeps the reason of a draft that already escalates on an existing kind byte-identical', () => {
    const flagged: RemovalDraftDefectWitness = { ...withChromaSeam(5), defect: true, kinds: ['halo'],
      scores: { ...cleanWitness.scores, chromaSeamStep: 5, haloFraction: 0.5 } };
    expect(shouldEscalateRemoval(flagged)).toEqual({ escalate: true, reason: 'halo 50% of edge pixels' });
  });
});
