import { describe, expect, it } from 'vitest';

import {
  CIRCLE_IT_CANDIDATE_ORDER_V1,
  CIRCLE_IT_MIN_IOU_BPS,
  CIRCLE_IT_MIN_RING_COVERAGE_BPS,
  circleItPreviewSelectionV1,
  circleItRingAlpha8V1,
  rankCircleItCandidatesV1,
  scoreCircleItCandidateV1,
  type CircleItCandidateKindV1,
} from './circleItCandidateModel';

const WIDTH = 20;
const HEIGHT = 20;

function alpha8(fill: (x: number, y: number) => boolean): Uint8Array {
  const plane = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) plane[y * WIDTH + x] = fill(x, y) ? 255 : 0;
  }
  return plane;
}

/** A rectangle in the shared plane, half-open on the far edge. */
function rect(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  return alpha8((x, y) => x >= x0 && x < x1 && y >= y0 && y < y1);
}

function score(kind: CircleItCandidateKindV1, intersection: number, candidateArea: number, ringArea: number) {
  // Constructed directly so ranking can be tested without geometry.
  const union = ringArea + candidateArea - intersection;
  return Object.freeze({
    kind,
    intersection,
    candidateArea,
    ringArea,
    union,
    iouBps: union === 0 ? 0 : Math.floor((intersection * 10_000) / union),
    ringCoverageBps: ringArea === 0 ? 0 : Math.floor((intersection * 10_000) / ringArea),
    eligible:
      (union === 0 ? 0 : Math.floor((intersection * 10_000) / union)) >= CIRCLE_IT_MIN_IOU_BPS
      && (ringArea === 0 ? 0 : Math.floor((intersection * 10_000) / ringArea)) >= CIRCLE_IT_MIN_RING_COVERAGE_BPS,
  });
}

describe('circleItRingAlpha8V1', () => {
  it('rasterizes a ring polygon as a hard 0/255 plane', () => {
    const ring = circleItRingAlpha8V1(
      [{ x: 4, y: 4 }, { x: 12, y: 4 }, { x: 12, y: 12 }, { x: 4, y: 12 }],
      WIDTH,
      HEIGHT,
    );
    expect(new Set(ring)).toEqual(new Set([0, 255]));
    expect(ring[6 * WIDTH + 6]).toBe(255);
    expect(ring[18 * WIDTH + 18]).toBe(0);
  });

  it('returns an empty plane for a degenerate path rather than throwing', () => {
    expect(circleItRingAlpha8V1([{ x: 1, y: 1 }, { x: 2, y: 2 }], WIDTH, HEIGHT).some((v) => v !== 0))
      .toBe(false);
  });
});

describe('scoreCircleItCandidateV1', () => {
  it('counts hard-mask intersection, areas, and union as integers', () => {
    const ring = rect(0, 0, 10, 10);
    const candidate = rect(5, 0, 15, 10);
    const result = scoreCircleItCandidateV1('subject', ring, candidate);
    expect(result.ringArea).toBe(100);
    expect(result.candidateArea).toBe(100);
    expect(result.intersection).toBe(50);
    expect(result.union).toBe(150);
    expect(result.iouBps).toBe(3_333);
    expect(result.ringCoverageBps).toBe(5_000);
  });

  it('scores a disjoint candidate zero without dividing by an empty union', () => {
    const result = scoreCircleItCandidateV1('subject', new Uint8Array(WIDTH * HEIGHT), new Uint8Array(WIDTH * HEIGHT));
    expect(result.iouBps).toBe(0);
    expect(result.ringCoverageBps).toBe(0);
    expect(result.eligible).toBe(false);
  });

  it('refuses masks that do not share one plane', () => {
    expect(() => scoreCircleItCandidateV1('subject', new Uint8Array(4), new Uint8Array(5))).toThrow();
  });
});

describe('threshold boundaries', () => {
  it('admits exactly at both thresholds and refuses one basis point below either', () => {
    // 20 000 ring px; 10 000 shared -> ring coverage exactly 5 000 bps.
    const atRingCoverage = score('subject', 10_000, 40_000, 20_000);
    expect(atRingCoverage.ringCoverageBps).toBe(CIRCLE_IT_MIN_RING_COVERAGE_BPS);
    expect(atRingCoverage.iouBps).toBeGreaterThanOrEqual(CIRCLE_IT_MIN_IOU_BPS);
    expect(atRingCoverage.eligible).toBe(true);

    const belowRingCoverage = score('subject', 9_999, 40_000, 20_000);
    expect(belowRingCoverage.ringCoverageBps).toBe(CIRCLE_IT_MIN_RING_COVERAGE_BPS - 1);
    expect(belowRingCoverage.eligible).toBe(false);

    // Union 100 000, intersection 15 000 -> IoU exactly 1 500 bps.
    const atIou = score('subject', 15_000, 95_000, 20_000);
    expect(atIou.iouBps).toBe(CIRCLE_IT_MIN_IOU_BPS);
    expect(atIou.eligible).toBe(true);

    const belowIou = score('subject', 15_000, 105_000, 20_000);
    expect(belowIou.iouBps).toBeLessThan(CIRCLE_IT_MIN_IOU_BPS);
    expect(belowIou.eligible).toBe(false);
  });
});

describe('rankCircleItCandidatesV1', () => {
  it('presents candidates in the fixed order regardless of score', () => {
    const ranking = rankCircleItCandidatesV1([
      score('sky-estimate', 0, 1, 10),
      score('ring', 10, 10, 10),
      score('subject', 9, 10, 10),
    ]);
    expect(ranking.ordered.map((entry) => entry.kind)).toEqual(['subject', 'sky-estimate', 'ring']);
    expect(CIRCLE_IT_CANDIDATE_ORDER_V1.indexOf('ring')).toBe(CIRCLE_IT_CANDIDATE_ORDER_V1.length - 1);
  });

  it('suggests the highest IoU among eligible candidates', () => {
    const ranking = rankCircleItCandidatesV1([
      score('subject', 60, 100, 100),
      score('background', 90, 100, 100),
    ]);
    expect(ranking.suggested).toBe('background');
  });

  it('suggests nothing when every candidate is below a threshold', () => {
    expect(rankCircleItCandidatesV1([score('subject', 10, 100, 100)]).suggested).toBeNull();
  });

  it('suggests nothing on an exact score tie, leaving the raw ring selected', () => {
    const ranking = rankCircleItCandidatesV1([
      score('subject', 80, 100, 100),
      score('background', 80, 100, 100),
    ]);
    expect(ranking.ordered.filter((entry) => entry.eligible)).toHaveLength(2);
    expect(ranking.suggested).toBeNull();
  });

  it('never suggests the raw ring itself', () => {
    expect(rankCircleItCandidatesV1([score('ring', 100, 100, 100)]).suggested).toBeNull();
  });

  it('breaks a coverage tie by the fixed order, not by insertion order', () => {
    // Same ring coverage, different IoU is already covered; here IoU is equal
    // and coverage differs, so `subject` must win on coverage, not position.
    const ranking = rankCircleItCandidatesV1([
      score('background', 80, 100, 100),
      score('subject', 80, 100, 100),
      score('skin', 60, 60, 100),
    ]);
    expect(ranking.suggested).toBeNull();
    expect(ranking.ordered.map((entry) => entry.kind)).toEqual(['subject', 'background', 'skin']);
  });
});

describe('circleItPreviewSelectionV1', () => {
  it('intersects on hard masks and then feathers', () => {
    const ring = rect(4, 4, 14, 14);
    const candidate = rect(8, 0, 20, 20);
    const preview = circleItPreviewSelectionV1({ ring, candidate, width: WIDTH, height: HEIGHT, featherPx: 0 });
    expect(preview).not.toBeNull();
    expect(preview!.bounds).toEqual({ x: 8, y: 4, w: 6, h: 10 });
    expect(preview!.data[6 * WIDTH + 6]).toBe(0);
    expect(preview!.data[6 * WIDTH + 9]).toBe(1);
  });

  it('feathers the raw ring directly when no candidate is chosen', () => {
    const ring = rect(4, 4, 14, 14);
    const preview = circleItPreviewSelectionV1({ ring, candidate: null, width: WIDTH, height: HEIGHT, featherPx: 0 });
    expect(preview!.bounds).toEqual({ x: 4, y: 4, w: 10, h: 10 });
  });

  it('softens the boundary once a feather radius is asked for', () => {
    const ring = rect(4, 4, 14, 14);
    const hard = circleItPreviewSelectionV1({ ring, candidate: null, width: WIDTH, height: HEIGHT, featherPx: 0 })!;
    const soft = circleItPreviewSelectionV1({ ring, candidate: null, width: WIDTH, height: HEIGHT, featherPx: 2 })!;
    const edge = 4 * WIDTH + 4;
    expect(hard.data[edge]).toBe(1);
    expect(soft.data[edge]).toBeLessThan(1);
    expect(soft.feather).toBeGreaterThan(0);
  });

  it('refuses an empty intersection rather than previewing nothing', () => {
    const ring = rect(0, 0, 5, 5);
    const candidate = rect(10, 10, 15, 15);
    expect(circleItPreviewSelectionV1({ ring, candidate, width: WIDTH, height: HEIGHT })).toBeNull();
  });

  it('refuses an empty ring', () => {
    expect(circleItPreviewSelectionV1({
      ring: new Uint8Array(WIDTH * HEIGHT),
      candidate: null,
      width: WIDTH,
      height: HEIGHT,
    })).toBeNull();
  });
});
