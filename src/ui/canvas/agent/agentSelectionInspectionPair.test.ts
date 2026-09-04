import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS } from '@/ui/canvas/agent/agentImageInspectionSample';

import {
  agentSelectionInspectionPairAgreesV1,
  computeAgentSelectionInspectionPairV1,
  reviewedSelectionFromAlpha8V1,
} from './agentSelectionInspectionPair';

const SIZE = 20;

/** The reviewed region: the left half of the document. */
function leftHalfAlpha8(): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE / 2; x += 1) data[y * SIZE + x] = 255;
  return data;
}

/**
 * A flat readback whose left half can be brightened independently, so the
 * "inside changed, outside did not" question has a definite answer.
 */
function readback(leftLuma: number, rightLuma: number): ReadbackPixels {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const offset = (y * SIZE + x) * 4;
      const value = x < SIZE / 2 ? leftLuma : rightLuma;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function pair(pixels: ReadbackPixels) {
  return computeAgentSelectionInspectionPairV1({
    pixels,
    documentWidth: SIZE,
    documentHeight: SIZE,
    selectionWidth: SIZE,
    selectionHeight: SIZE,
    approvedAlpha8: leftHalfAlpha8(),
  });
}

describe('reviewedSelectionFromAlpha8V1', () => {
  it('builds a selection at the approved grid from the approved bytes', () => {
    const selection = reviewedSelectionFromAlpha8V1(SIZE, SIZE, leftHalfAlpha8())!;
    expect(selection.width).toBe(SIZE);
    expect(selection.height).toBe(SIZE);
    expect(selection.data[0]).toBe(1);
    expect(selection.data[SIZE - 1]).toBe(0);
  });

  it('refuses bytes that do not describe the grid', () => {
    expect(reviewedSelectionFromAlpha8V1(SIZE, SIZE, new Uint8Array(3))).toBeNull();
    expect(reviewedSelectionFromAlpha8V1(0, SIZE, new Uint8Array(0))).toBeNull();
    expect(reviewedSelectionFromAlpha8V1(SIZE, SIZE, [] as unknown as Uint8Array)).toBeNull();
  });
});

describe('computeAgentSelectionInspectionPairV1', () => {
  it('splits one bounded read into complementary, non-overlapping scopes', () => {
    const result = pair(readback(40, 200))!;
    expect(result.grid).toEqual({ width: SIZE, height: SIZE });
    // Every cell belongs to exactly one scope: the two counts partition the grid.
    expect(result.selected.sampleCount + result.complement.sampleCount).toBe(SIZE * SIZE);
    expect(result.selected.sampleCount).toBe((SIZE * SIZE) / 2);
    // Each scope reads only its own pixels.
    expect(result.selected.meanLuma).toBeCloseTo(40, 5);
    expect(result.complement.meanLuma).toBeCloseTo(200, 5);
  });

  it('refuses an unbounded readback rather than sampling it', () => {
    const oversize = AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS + 1;
    expect(computeAgentSelectionInspectionPairV1({
      pixels: { width: oversize, height: 1, data: new Uint8Array(oversize * 4) },
      documentWidth: SIZE,
      documentHeight: SIZE,
      selectionWidth: SIZE,
      selectionHeight: SIZE,
      approvedAlpha8: leftHalfAlpha8(),
    })).toBeNull();
  });

  it('refuses when the approved bytes do not describe their declared grid', () => {
    expect(computeAgentSelectionInspectionPairV1({
      pixels: readback(40, 200),
      documentWidth: SIZE,
      documentHeight: SIZE,
      selectionWidth: SIZE,
      selectionHeight: SIZE,
      approvedAlpha8: new Uint8Array(4),
    })).toBeNull();
  });

  it('is deterministic for the same buffer and the same region', () => {
    expect(pair(readback(40, 200))).toEqual(pair(readback(40, 200)));
  });
});

describe('agentSelectionInspectionPairAgreesV1', () => {
  const TOLERANCE = 1;

  it('accepts a change confined to the reviewed region', () => {
    const before = pair(readback(40, 200))!;
    const after = pair(readback(90, 200))!;
    expect(agentSelectionInspectionPairAgreesV1(before, after, TOLERANCE)).toBe(true);
  });

  it('refuses a preview that changed nothing inside the region', () => {
    const before = pair(readback(40, 200))!;
    expect(agentSelectionInspectionPairAgreesV1(before, before, TOLERANCE)).toBe(false);
  });

  it('refuses a leak: the outside moved too', () => {
    const before = pair(readback(40, 200))!;
    const leaked = pair(readback(90, 150))!;
    expect(agentSelectionInspectionPairAgreesV1(before, leaked, TOLERANCE)).toBe(false);
  });

  it('refuses when the two reads were taken at different grids', () => {
    const before = pair(readback(40, 200))!;
    const other = computeAgentSelectionInspectionPairV1({
      pixels: { width: 10, height: 10, data: new Uint8Array(10 * 10 * 4).fill(255) },
      documentWidth: SIZE,
      documentHeight: SIZE,
      selectionWidth: SIZE,
      selectionHeight: SIZE,
      approvedAlpha8: leftHalfAlpha8(),
    })!;
    expect(agentSelectionInspectionPairAgreesV1(before, other, TOLERANCE)).toBe(false);
  });
});
