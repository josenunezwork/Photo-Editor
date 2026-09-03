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
const OVERLAY_GEOMETRY_SOURCE = readFileSync(
  fileURLToPath(new URL('./agent/agentCanvasEdgeOverlayGeometry.ts', import.meta.url)),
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

/**
 * CR3 — the source shape of the canvas-edge overlay seam.
 *
 * These are text assertions on purpose. The rules they pin are structural
 * (which trees the eager Canvas may import, whether an overlay root accepts
 * input) and would not fail a behavioural test until a user was already paying
 * for the bytes or losing the brush tool.
 */
describe('CR3 canvas-edge overlay host source shape', () => {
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

  it('renders the overlay host as an empty pointer-events-none root', () => {
    const host = /<div\n\s+className="pointer-events-none absolute inset-0 z-\[6\]"\n\s+data-canvas-edge-overlay-host="true"\n\s+ref=\{canvasEdgeOverlayHostRef\}\n\s+\/>/;
    expect(host.test(CANVAS_VIEW_SOURCE)).toBe(true);
  });

  it('keeps the 44 px interactive lane in the pure module and out of the host root', () => {
    // The lane width lives in the pure module, and the Canvas never widens it.
    expect(OVERLAY_GEOMETRY_SOURCE).toContain('CANVAS_EDGE_OVERLAY_LANE_WIDTH_PX_V1 = 44');
    const hostElement = /<div\n\s+className="([^"]*)"\n\s+data-canvas-edge-overlay-host="true"/
      .exec(CANVAS_VIEW_SOURCE)?.[1];
    expect(hostElement).toBeDefined();
    expect(hostElement).toContain('pointer-events-none');
    expect(hostElement?.includes('pointer-events-auto')).toBe(false);
  });

  it('publishes geometry from the shared pan/zoom derivation, never a DOM measurement', () => {
    expect(CANVAS_VIEW_SOURCE).toContain('deriveCanvasEdgeOverlayDocumentRectV1(');
    expect(OVERLAY_GEOMETRY_SOURCE).toContain('const left = clamp(viewport.panX, 0, canvasSize.width);');
    expect(OVERLAY_GEOMETRY_SOURCE).toContain(
      'const right = clamp(viewport.panX + document.width * viewport.zoom, 0, canvasSize.width);',
    );
    // No `getBoundingClientRect` of the image feeds the band.
    expect(OVERLAY_GEOMETRY_SOURCE.includes('getBoundingClientRect')).toBe(false);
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
