import { describe, expect, it } from 'vitest';

import {
  AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS,
  agentImageInspectionMaxEdge,
  agentImageInspectionReadbackIsBounded,
  maskAgentImageInspectionSelectionSample,
} from './agentImageInspectionSample';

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
});
