import { describe, expect, it } from 'vitest';

import {
  AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS,
  agentImageInspectionBoundedMaxSamples,
  agentImageInspectionMaxEdge,
  agentImageInspectionMaxEdgeForSamples,
  agentImageInspectionReadbackIsBounded,
  cropAgentImageInspectionRectSample,
  maskAgentImageInspectionSelectionSample,
} from './agentImageInspectionSample';
import { computeAgentSelectionCoverageV1 } from './agentSelectionCoverageCompute';

describe('agent image inspection readback bounds', () => {
  it.each([[16_384, 16_384], [16_384, 1], [1, 16_384], [10_000, 7_000]])('caps a %ix%i inspection readback before allocation', (width, height) => {
    const edge = agentImageInspectionMaxEdge(width, height);
    expect(edge).not.toBeNull();
    const scale = Math.min(1, (edge ?? 1) / Math.max(width, height));
    expect(Math.max(1, Math.round(width * scale)) * Math.max(1, Math.round(height * scale))).toBeLessThanOrEqual(AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
  });

  it('rejects a compositor result that exceeds the inspection cap', () => {
    expect(agentImageInspectionReadbackIsBounded({ width: 65_537, height: 1, data: new Uint8Array(65_537 * 4) })).toBe(false);
  });

  it('zeros sparse unselected RGB and multiplies feather coverage into alpha', () => {
    const selection = {
      id: 'selection', width: 4, height: 1, bounds: { x: 0, y: 0, w: 4, h: 1 }, feather: 1,
      data: new Float32Array([0, 0.5, 1, 0]),
    };
    const result = maskAgentImageInspectionSelectionSample(
      { width: 4, height: 1, data: new Uint8Array([250, 1, 2, 255, 10, 20, 30, 200, 40, 50, 60, 255, 70, 80, 90, 255]) },
      4, 1, selection,
    );
    expect(result?.data).toEqual(new Uint8Array([0, 0, 0, 0, 10, 20, 30, 100, 40, 50, 60, 255, 0, 0, 0, 0]));
  });

  it('crops only trusted rect-centre samples and fails closed when no capped sample falls inside', () => {
    const source = { width: 4, height: 1, data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) };
    expect(cropAgentImageInspectionRectSample(source, 4, 1, { x: 1, y: 0, width: 2, height: 1 })?.data).toEqual(new Uint8Array([5, 6, 7, 8, 9, 10, 11, 12]));
    expect(cropAgentImageInspectionRectSample(source, 4, 1, { x: 4, y: 0, width: 1, height: 1 })).toBeNull();
  });
});

describe('computeAgentSelectionCoverageV1 (ADR 0031)', () => {
  it('reports document and bounds coverage as basis points on a bounded grid', () => {
    // Left half of a 4x1 document fully selected; bounds name that half.
    const selection = {
      id: 'selection', width: 4, height: 1, bounds: { x: 0, y: 0, w: 2, h: 1 }, feather: 0,
      data: new Float32Array([1, 1, 0, 0]),
    };
    const coverage = computeAgentSelectionCoverageV1(selection, 4, 1, { x: 0, y: 0, width: 2, height: 1 });
    expect(coverage).toEqual({ coverageOfBoundsBp: 10_000, coverageOfDocumentBp: 5000 });
  });

  it('weights feathered coverage fractionally', () => {
    const selection = {
      id: 'selection', width: 4, height: 1, bounds: { x: 0, y: 0, w: 4, h: 1 }, feather: 1,
      data: new Float32Array([0.5, 0.5, 0.5, 0.5]),
    };
    const coverage = computeAgentSelectionCoverageV1(selection, 4, 1, { x: 0, y: 0, width: 4, height: 1 });
    expect(coverage).toEqual({ coverageOfBoundsBp: 5000, coverageOfDocumentBp: 5000 });
  });

  it('fails closed on invalid dimensions or an out-of-document bounds rect', () => {
    const selection = {
      id: 'selection', width: 4, height: 1, bounds: { x: 0, y: 0, w: 4, h: 1 }, feather: 0,
      data: new Float32Array([1, 1, 1, 1]),
    };
    expect(computeAgentSelectionCoverageV1(selection, 0, 1, { x: 0, y: 0, width: 1, height: 1 })).toBeNull();
    expect(computeAgentSelectionCoverageV1(selection, 4, 1, { x: 3, y: 0, width: 2, height: 1 })).toBeNull();
    expect(computeAgentSelectionCoverageV1(selection, 4, 1, { x: 0, y: 0, width: 0, height: 1 })).toBeNull();
    expect(computeAgentSelectionCoverageV1(selection, 4, 1, { x: -1, y: 0, width: 1, height: 1 })).toBeNull();
  });

  it('stays inside the bounded sampling grid for a large document', () => {
    const selection = {
      id: 'selection', width: 8, height: 8, bounds: { x: 0, y: 0, w: 8, h: 8 }, feather: 0,
      data: new Float32Array(64).fill(1),
    };
    const coverage = computeAgentSelectionCoverageV1(selection, 100_000, 100_000, { x: 0, y: 0, width: 100_000, height: 100_000 });
    expect(coverage).not.toBeNull();
    expect(coverage!.coverageOfDocumentBp).toBeGreaterThanOrEqual(0);
    expect(coverage!.coverageOfDocumentBp).toBeLessThanOrEqual(10_000);
  });
});

describe('CR6 — a caller may narrow the readback cap, never widen it', () => {
  it('clamps every request to the shipped per-call ceiling', () => {
    expect(agentImageInspectionBoundedMaxSamples(3_640)).toBe(3_640);
    expect(agentImageInspectionBoundedMaxSamples(32_768)).toBe(32_768);
    // The one direction that must be impossible.
    expect(agentImageInspectionBoundedMaxSamples(1_000_000)).toBe(AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
    expect(agentImageInspectionBoundedMaxSamples(AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS + 1))
      .toBe(AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
  });

  it('falls back to the shipped ceiling for anything absent or nonsensical', () => {
    for (const value of [undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(agentImageInspectionBoundedMaxSamples(value)).toBe(AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);
    }
  });

  it('derives a smaller max edge for a smaller cap and keeps the default identical', () => {
    const narrow = agentImageInspectionMaxEdgeForSamples(4_000, 3_000, 3_640);
    const shipped = agentImageInspectionMaxEdge(4_000, 3_000);
    expect(narrow).not.toBeNull();
    expect(shipped).not.toBeNull();
    expect(narrow!).toBeLessThan(shipped!);
    // The whole-document baseline: ten of these reads must fit one envelope.
    const scale = Math.min(1, narrow! / 4_000);
    expect(Math.max(1, Math.round(4_000 * scale)) * Math.max(1, Math.round(3_000 * scale))).toBeLessThanOrEqual(3_640);
    expect(agentImageInspectionMaxEdgeForSamples(4_000, 3_000, AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS)).toBe(shipped);
    expect(agentImageInspectionMaxEdgeForSamples(0, 10, 3_640)).toBeNull();
  });
});
