import { describe, expect, it } from 'vitest';

import {
  AGENT_CHECKPOINT_DIFF_HOTSPOT_MAX,
  AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_FLOOR,
  AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_THRESHOLD,
  computeAgentCheckpointDiffHotspotsV1,
} from './agentCheckpointDiffHotspots';
import type { AgentImageInspectionPixels } from './agentImageInspection';

/**
 * CR6 Cut B (`.codex/cr6-marks-on-the-photo.md` §3.10, criterion 8).
 *
 * The whole point of these fixtures is that a hotspot is a MEASUREMENT: the
 * threshold, the minimum area, the connectivity and every tie-break are pinned
 * here, because each one is what stops a smooth global edit from being
 * reported as three invented zones, and a one-code resampling wobble from
 * being reported at all.
 */
function pixels(width: number, height: number, fill: readonly [number, number, number, number]): AgentImageInspectionPixels {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = fill[0];
    data[index * 4 + 1] = fill[1];
    data[index * 4 + 2] = fill[2];
    data[index * 4 + 3] = fill[3];
  }
  return { width, height, data };
}

function paint(
  target: AgentImageInspectionPixels,
  points: readonly (readonly [number, number])[],
  value: readonly [number, number, number, number],
): AgentImageInspectionPixels {
  for (const [x, y] of points) {
    const offset = (y * target.width + x) * 4;
    target.data[offset] = value[0];
    target.data[offset + 1] = value[1];
    target.data[offset + 2] = value[2];
    target.data[offset + 3] = value[3];
  }
  return target;
}

/** A 2 x 2 block is the smallest component the minimum-area floor admits. */
function block(x: number, y: number): readonly (readonly [number, number])[] {
  return [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
}

const geometry = { documentWidth: 80, documentHeight: 80 } as const;

describe('computeAgentCheckpointDiffHotspotsV1', () => {
  it('returns nothing at all for an identical pair, rather than a zero-magnitude zone', () => {
    const before = pixels(8, 8, [10, 20, 30, 255]);
    const after = pixels(8, 8, [10, 20, 30, 255]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, after, geometry)).toEqual([]);
  });

  it('counts an ALPHA-ONLY change exactly like an RGB one', () => {
    const before = pixels(8, 8, [10, 20, 30, 255]);
    const after = paint(pixels(8, 8, [10, 20, 30, 255]), block(1, 1), [10, 20, 30, 100]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.areaPixels).toBe(4);
  });

  it('admits a component at the absolute threshold and refuses the code below it', () => {
    const before = pixels(8, 8, [10, 10, 10, 255]);
    const admitted = paint(pixels(8, 8, [10, 10, 10, 255]), block(2, 2), [10 + AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_THRESHOLD, 10, 10, 255]);
    const refused = paint(pixels(8, 8, [10, 10, 10, 255]), block(2, 2), [10 + AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_THRESHOLD - 1, 10, 10, 255]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, admitted, geometry)).toHaveLength(1);
    // The whole frame moved by less than the floor, so nothing is a hotspot —
    // the relative rule alone would have promoted this noise to a finding.
    expect(computeAgentCheckpointDiffHotspotsV1(before, refused, geometry)).toEqual([]);
  });

  it('drops a region below the relative threshold when a far larger change is present', () => {
    const before = pixels(16, 16, [0, 0, 0, 255]);
    const after = pixels(16, 16, [0, 0, 0, 255]);
    paint(after, block(1, 1), [200, 0, 0, 255]);
    // 20% of 200 is 40, so a 30-code region is below the relative threshold.
    paint(after, block(10, 10), [30, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.sampleBounds).toEqual({ x: 1, y: 1, width: 2, height: 2 });
  });

  it('drops a component below the minimum area', () => {
    const before = pixels(16, 16, [0, 0, 0, 255]);
    const three = paint(pixels(16, 16, [0, 0, 0, 255]), [[2, 2], [3, 2], [2, 3]], [200, 0, 0, 255]);
    const four = paint(pixels(16, 16, [0, 0, 0, 255]), block(2, 2), [200, 0, 0, 255]);
    expect(AGENT_CHECKPOINT_DIFF_HOTSPOT_MIN_AREA_FLOOR).toBe(4);
    expect(computeAgentCheckpointDiffHotspotsV1(before, three, geometry)).toEqual([]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, four, geometry)).toHaveLength(1);
  });

  it('joins two diagonally touching blocks into ONE component (8-connectivity)', () => {
    const before = pixels(16, 16, [0, 0, 0, 255]);
    const after = pixels(16, 16, [0, 0, 0, 255]);
    paint(after, block(2, 2), [200, 0, 0, 255]);
    // (4,4) touches (3,3) only at a corner: 4-connectivity would see two.
    paint(after, block(4, 4), [200, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.areaPixels).toBe(8);
    expect(hotspots[0]?.sampleBounds).toEqual({ x: 2, y: 2, width: 4, height: 4 });
  });

  it('keeps two components apart when they touch at no corner at all', () => {
    const before = pixels(16, 16, [0, 0, 0, 255]);
    const after = pixels(16, 16, [0, 0, 0, 255]);
    paint(after, block(2, 2), [200, 0, 0, 255]);
    paint(after, block(9, 9), [200, 0, 0, 255]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, after, geometry)).toHaveLength(2);
  });

  it('ranks by total movement first, and breaks an exact tie deterministically', () => {
    const before = pixels(24, 24, [0, 0, 0, 255]);
    const after = pixels(24, 24, [0, 0, 0, 255]);
    // Identical magnitude and identical area: only position can separate them,
    // and the rule is top-most, then left-most.
    paint(after, block(10, 10), [200, 0, 0, 255]);
    paint(after, block(2, 2), [200, 0, 0, 255]);
    paint(after, block(18, 2), [200, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots.map((hotspot) => hotspot.sampleBounds.x)).toEqual([2, 18, 10]);
    expect(hotspots.map((hotspot) => hotspot.rank)).toEqual([1, 2, 3]);
    // The same input twice is deep-equal: a re-render cannot reshuffle pins.
    expect(computeAgentCheckpointDiffHotspotsV1(before, after, geometry)).toEqual(hotspots);
  });

  it('reports a smooth global change as ONE component, not three fabricated zones', () => {
    const before = pixels(12, 12, [40, 40, 40, 255]);
    const after = pixels(12, 12, [90, 40, 40, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.coverageBp).toBe(10_000);
    expect(hotspots[0]?.sampleBounds).toEqual({ x: 0, y: 0, width: 12, height: 12 });
  });

  it('caps the output at three however many components survive', () => {
    const before = pixels(32, 32, [0, 0, 0, 255]);
    const after = pixels(32, 32, [0, 0, 0, 255]);
    for (let index = 0; index < 6; index += 1) {
      paint(after, block(index * 5, index * 5), [200, 0, 0, 255]);
    }
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(hotspots).toHaveLength(AGENT_CHECKPOINT_DIFF_HOTSPOT_MAX);
    expect(hotspots.map((hotspot) => hotspot.rank)).toEqual([1, 2, 3]);
  });

  it('projects sample bounds onto the document with floor in and ceil out', () => {
    const before = pixels(10, 10, [0, 0, 0, 255]);
    const after = paint(pixels(10, 10, [0, 0, 0, 255]), block(3, 3), [200, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, { documentWidth: 105, documentHeight: 105 });
    // 3..5 of 10 maps to floor(31.5)=31 .. ceil(52.5)=53 of 105. A bound that
    // rounded INWARD would draw over pixels the sample never covered.
    expect(hotspots[0]?.documentBounds).toEqual({ x: 31, y: 31, width: 22, height: 22 });
    expect(hotspots[0]?.anchor).toEqual({ x: 42, y: 42 });
  });

  it('clamps the anchor inside the document even at the far edge', () => {
    const before = pixels(8, 8, [0, 0, 0, 255]);
    const after = paint(pixels(8, 8, [0, 0, 0, 255]), block(6, 6), [200, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, { documentWidth: 16, documentHeight: 16 });
    expect(hotspots[0]?.anchor.x).toBeLessThan(16);
    expect(hotspots[0]?.anchor.y).toBeLessThan(16);
    expect(hotspots[0]?.documentBounds.x + hotspots[0]!.documentBounds.width).toBeLessThanOrEqual(16);
  });

  it('anchors at the MAGNITUDE-weighted centroid, not the bounding-box centre', () => {
    const before = pixels(16, 16, [0, 0, 0, 255]);
    const after = pixels(16, 16, [0, 0, 0, 255]);
    // One long horizontal band whose left half moved far more than its right.
    paint(after, [[2, 8], [3, 8], [2, 9], [3, 9]], [255, 0, 0, 255]);
    paint(after, [[4, 8], [5, 8], [4, 9], [5, 9]], [60, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, { documentWidth: 16, documentHeight: 16 });
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.sampleBounds).toEqual({ x: 2, y: 8, width: 4, height: 2 });
    // The box centre is x = 4; the weighted centroid sits left of it.
    expect(hotspots[0]?.anchor.x).toBeLessThan(4);
  });

  it('reports a SIGNED luminance movement and names the ratio axes it can measure', () => {
    const before = pixels(8, 8, [100, 100, 100, 255]);
    const brighter = pixels(8, 8, [160, 160, 160, 255]);
    const darker = pixels(8, 8, [40, 40, 40, 255]);
    const up = computeAgentCheckpointDiffHotspotsV1(before, brighter, geometry)[0];
    const down = computeAgentCheckpointDiffHotspotsV1(before, darker, geometry)[0];
    expect(up?.luminanceDeltaBp).toBeGreaterThan(0);
    expect(down?.luminanceDeltaBp).toBeLessThan(0);
    expect(up?.redGreenDeltaBp).toBe(0);
    expect(up?.blueGreenDeltaBp).toBe(0);
  });

  it('leaves a ratio null where green is zero on either side', () => {
    const before = pixels(8, 8, [10, 0, 10, 255]);
    const after = pixels(8, 8, [90, 0, 10, 255]);
    const hotspot = computeAgentCheckpointDiffHotspotsV1(before, after, geometry)[0];
    expect(hotspot?.redGreenDeltaBp).toBeNull();
    expect(hotspot?.blueGreenDeltaBp).toBeNull();
    expect(hotspot?.luminanceDeltaBp).toBeGreaterThan(0);
  });

  it('measures a red cast as a positive red/green movement', () => {
    const before = pixels(8, 8, [100, 100, 100, 255]);
    const after = pixels(8, 8, [150, 100, 100, 255]);
    const hotspot = computeAgentCheckpointDiffHotspotsV1(before, after, geometry)[0];
    // r/g moves 1.00 -> 1.50, and a ratio is carried in bp of 2.0.
    expect(hotspot?.redGreenDeltaBp).toBe(2_500);
    expect(hotspot?.blueGreenDeltaBp).toBe(0);
  });

  it('refuses a mismatched or malformed pair instead of guessing', () => {
    const before = pixels(8, 8, [0, 0, 0, 255]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, pixels(8, 7, [9, 9, 9, 255]), geometry)).toEqual([]);
    expect(computeAgentCheckpointDiffHotspotsV1(before, pixels(8, 8, [9, 9, 9, 255]), { documentWidth: 0, documentHeight: 8 })).toEqual([]);
    expect(computeAgentCheckpointDiffHotspotsV1(
      { width: 4, height: 4, data: new Uint8Array(8) },
      pixels(4, 4, [9, 9, 9, 255]),
      geometry,
    )).toEqual([]);
  });

  it('carries no execution authority and freezes what it returns', () => {
    const before = pixels(8, 8, [0, 0, 0, 255]);
    const after = paint(pixels(8, 8, [0, 0, 0, 255]), block(2, 2), [200, 0, 0, 255]);
    const hotspots = computeAgentCheckpointDiffHotspotsV1(before, after, geometry);
    expect(Object.isFrozen(hotspots)).toBe(true);
    expect(Object.isFrozen(hotspots[0])).toBe(true);
    expect(hotspots[0]?.executionAuthority).toBe('none');
    expect(hotspots[0]?.version).toBe('agent-checkpoint-diff-hotspot-v1');
  });
});
