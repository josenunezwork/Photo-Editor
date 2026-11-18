import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const canvas = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const port = readFileSync(new URL('../../lib/automation/agent/canvasPort.ts', import.meta.url), 'utf8');

describe('Agent document geometry Canvas gateway', () => {
  it('exposes only the closed request and inert result across the automation port', () => {
    const declaration = port.slice(port.indexOf('executeAgentDocumentGeometry:'), port.indexOf('assessAgentCanvasCapability:'));
    expect(declaration).toContain('request: AgentDocumentGeometryV1');
    expect(declaration).toContain('Promise<AgentDocumentGeometryExecutionResult>');
    expect(declaration).not.toMatch(/Snapshot|Compositor|LayerResourceBridge|layerId|pixels|mask/);
  });

  it('keeps the retired local tool gateway out of the mounted canvas', () => {
    for (const retired of ['executeAgentDocumentGeometry', 'executeAgentRasterTransform', 'assessAgentCanvasCapability', 'computeAgentColorRangeSelection']) {
      expect(canvas).not.toContain(retired);
    }
  });
});
