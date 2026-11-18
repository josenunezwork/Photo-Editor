import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { estimateAgentCanvasCapability } from '@/lib/automation/agent/execution/agentCanvasCapability';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

const CANVAS_VIEW_SOURCE = readFileSync(
  fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)),
  'utf8',
);
function document() {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 64, height: 64 });
  return createDocument({ id: 'document-1', name: 'Document', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
}

describe('Canvas Agent capability bridge contract', () => {
  it('admits only a bounded closed resize request on a healthy renderer', () => {
    expect(estimateAgentCanvasCapability({
      action: { kind: 'resize-canvas', width: 128, height: 96 },
      contextLost: false,
      document: document(),
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toMatchObject({ allowed: true, reason: 'allowed' });
  });

  it('fails closed for context loss and unrecognized action shapes', () => {
    const current = document();
    expect(estimateAgentCanvasCapability({
      action: { kind: 'resize-canvas', width: 128, height: 96 },
      contextLost: true,
      document: current,
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toEqual({ allowed: false, estimatedBytes: null, reason: 'context-lost' });
    expect(estimateAgentCanvasCapability({
      action: { kind: 'freeform-command', width: 128, height: 96 },
      contextLost: false,
      document: current,
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toEqual({ allowed: false, estimatedBytes: null, reason: 'invalid-input' });
  });
});

describe('Canvas display boundary', () => {
  it('adds no static import from the automation runtime or Agent Run UI', () => {
    const staticImports = [...CANVAS_VIEW_SOURCE.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
      .map((match) => match[1] ?? '');
    expect(staticImports).not.toContain('@/automationRuntime/proposalPreviewCoordinator');
    for (const specifier of staticImports) {
      expect(specifier.startsWith('@/automationRuntime/')).toBe(false);
      expect(specifier.startsWith('@/ui/automation/agentRun/')).toBe(false);
    }
    // The rail, the release token, the taste ledger, and the critic are the
    // four modules whose arrival in the eager graph this rule exists to stop.
    for (const banned of [
      'AgentProposalStrengthRail',
      'agentProposalStrengthRelease',
      'agentTasteLedger',
      'agentEditCritic',
    ]) {
      expect(CANVAS_VIEW_SOURCE.includes(banned)).toBe(false);
    }
  });

  it('keeps the retired edge-overlay host out of the canvas', () => {
    expect(CANVAS_VIEW_SOURCE).not.toContain('registerCanvasEdgeOverlay');
    expect(CANVAS_VIEW_SOURCE).not.toContain('data-canvas-edge-overlay-host');
  });

  it('reaches the displayed-frame readback orchestration only by dynamic import', () => {
    expect(CANVAS_VIEW_SOURCE).toContain(
      "await import('./agent/agentDisplayedTransientFrameInspection')",
    );
    // Type-only is fine — it is erased. A value import would not be.
    expect(CANVAS_VIEW_SOURCE).toContain(
      "import type {\n  DisplayedTransientFrameInspectionRequestV1,\n  DisplayedTransientFrameV1,\n} from './agent/agentDisplayedTransientFrameInspection';",
    );
    const staticImports = [...CANVAS_VIEW_SOURCE.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
      .map((match) => match[1] ?? '');
    expect(staticImports).not.toContain('./agent/agentDisplayedTransientFrameInspection');
  });

  it('keeps exactly five persistent aria-live regions', () => {
    expect(
      CANVAS_VIEW_SOURCE.match(
        /^ {6}<div (?:aria-atomic="true" )?aria-live="polite" className="sr-only">$/gm,
      ),
    ).toHaveLength(5);
  });
});
