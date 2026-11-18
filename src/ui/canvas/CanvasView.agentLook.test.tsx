import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const CANVAS_VIEW_SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
const CANVAS_PORT_SOURCE = readFileSync(resolve(process.cwd(), 'src/lib/automation/agent/canvasPort.ts'), 'utf8');
const SAMPLE_SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/canvas/agent/agentImageInspectionSample.ts'), 'utf8');

describe('Canvas inspection imports', () => {
  it('keeps the automation runtime and Agent Run UI out of the eager canvas graph', () => {
    const staticImports = [...CANVAS_VIEW_SOURCE.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
      .map((match) => match[1] ?? '');
    for (const specifier of staticImports) {
      expect(specifier.startsWith('@/automationRuntime/')).toBe(false);
      expect(specifier.startsWith('@/ui/automation/agentRun/')).toBe(false);
    }
    for (const banned of ['agentLookFinding', 'agentLookExecution', 'agentLookEntry', 'AgentLookController']) {
      expect(CANVAS_VIEW_SOURCE.includes(banned)).toBe(false);
    }
  });

  it('lets an inspection narrow its readback cap and never widen it', () => {
    // The literal the rect path used to hard-code is gone from the seam.
    expect(CANVAS_VIEW_SOURCE).toContain('compositor.captureCompositeRectSample(target, trustedRect!, maxSamples)');
    expect(CANVAS_VIEW_SOURCE).toContain('sampleModule.agentImageInspectionBoundedMaxSamples(maxReadbackSamples)');
    // The clamp is one-directional, and it lives in the sample module.
    expect(SAMPLE_SOURCE).toContain('return Math.min(requested, AGENT_IMAGE_INSPECTION_MAX_READBACK_PIXELS);');
    // The field exists on the local canvas port only. No provider DTO parser
    // mentions it, so no provider request can reach it.
    expect(CANVAS_PORT_SOURCE).toContain('maxReadbackSamples?: number;');
    const parserSource = readFileSync(resolve(process.cwd(), 'src/lib/automation/agent/agentImageInspection.ts'), 'utf8');
    expect(parserSource.includes('maxReadbackSamples')).toBe(false);
  });
});

describe('Canvas inspection endpoints', () => {
  it('exposes only private numeric checkpoint observations on the canvas', () => {
    for (const retired of ['checkpointDiffImage', 'agentCheckpointDiffImage', 'checkpointDiff,']) {
      expect(CANVAS_VIEW_SOURCE).not.toContain(retired);
    }
    expect(CANVAS_VIEW_SOURCE).toContain('capturePrivateCheckpointBaseline,');
    expect(CANVAS_VIEW_SOURCE).toContain('diffPrivateCheckpoint,');
  });

  it('keeps the retired marks painter and controls out of the canvas', () => {
    for (const retired of ['presentTransientCanvasMarks', 'TransientCanvasMarksOverlay', 'transientCanvasMarkPainters']) {
      expect(CANVAS_VIEW_SOURCE).not.toContain(retired);
    }
  });

  it('fetches provenance only inside the one-shot human inspection', () => {
    expect(CANVAS_VIEW_SOURCE.match(/void import\('@\/lib\/pixelOps\/pixelProvenance'\)/g)).toHaveLength(1);
    expect(/^import\s+(?!type\b)[^;]*pixelOps\/pixelProvenance/m.test(CANVAS_VIEW_SOURCE)).toBe(false);
    expect(CANVAS_VIEW_SOURCE).toContain('inspectPixelProvenanceAt(document, x, y)');
  });
});
