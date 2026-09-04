import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * CR6 — the source shape of the Canvas seam.
 *
 * These are text assertions on purpose, for the reason the CR3 block in
 * `CanvasView.agentCapability.test.ts` gives: the rules are structural — which
 * trees the eager Canvas may import, where a layer sits in the paint order,
 * and whether a readback cap can be widened — and a behavioural test would not
 * fail until a user was already paying for the bytes or looking at a mark
 * drawn over pixels nobody measured.
 */
const CANVAS_VIEW_SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
const CANVAS_PORT_SOURCE = readFileSync(resolve(process.cwd(), 'src/lib/automation/agent/canvasPort.ts'), 'utf8');
const SAMPLE_SOURCE = readFileSync(resolve(process.cwd(), 'src/ui/canvas/agent/agentImageInspectionSample.ts'), 'utf8');

describe('CR6 canvas marks seam', () => {
  it('keeps the automation runtime and Agent Run UI out of the eager canvas graph', () => {
    const staticImports = [...CANVAS_VIEW_SOURCE.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
      .map((match) => match[1] ?? '');
    for (const specifier of staticImports) {
      expect(specifier.startsWith('@/automationRuntime/')).toBe(false);
      expect(specifier.startsWith('@/ui/automation/agentRun/')).toBe(false);
    }
    // The two modules CR6 does add are agent-agnostic by construction.
    expect(staticImports).toContain('./overlay/transientCanvasMarkPainters');
    expect(staticImports).toContain('./overlay/TransientCanvasMarksOverlay');
    for (const banned of ['agentLookFinding', 'agentLookExecution', 'agentLookEntry', 'AgentLookController']) {
      expect(CANVAS_VIEW_SOURCE.includes(banned)).toBe(false);
    }
  });

  it('keeps the marks modules free of every agent, store and annotation import', () => {
    for (const path of [
      'src/ui/canvas/overlay/transientCanvasMarkPainters.ts',
      'src/ui/canvas/overlay/TransientCanvasMarksOverlay.tsx',
    ]) {
      const source = readFileSync(resolve(process.cwd(), path), 'utf8');
      const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? '');
      for (const specifier of specifiers) {
        expect(specifier.startsWith('@/lib/automation/')).toBe(false);
        expect(specifier.startsWith('@/automationRuntime/')).toBe(false);
        expect(specifier.startsWith('@/ui/automation/')).toBe(false);
        expect(specifier.startsWith('@/state/')).toBe(false);
      }
      expect(source.includes('annotationSlice')).toBe(false);
      expect(source.includes('AnnotationOverlay')).toBe(false);
    }
  });

  it('paints the marks after the quick mask and before the selection ants', () => {
    const quickMask = CANVAS_VIEW_SOURCE.indexOf('        drawQuickMaskTint();');
    const marks = CANVAS_VIEW_SOURCE.indexOf('drawTransientCanvasMarksV1(context,');
    const ants = CANVAS_VIEW_SOURCE.indexOf('drawMarchingAnts(context, committedSelectionBoundary');
    expect(quickMask).toBeGreaterThan(-1);
    expect(marks).toBeGreaterThan(-1);
    expect(ants).toBeGreaterThan(-1);
    expect(marks).toBeGreaterThan(quickMask);
    expect(marks).toBeLessThan(ants);
  });

  it('mounts the pin host above the overlay canvas and below durable annotations', () => {
    // z-5 overlay canvas < z-6 edge host < z-7 marks < z-9 annotations.
    expect(CANVAS_VIEW_SOURCE).toContain('data-canvas-edge-overlay-host="true"');
    const marksHost = CANVAS_VIEW_SOURCE.indexOf('<TransientCanvasMarksOverlay');
    const annotations = CANVAS_VIEW_SOURCE.indexOf('<AnnotationOverlayLazy');
    const edgeHost = CANVAS_VIEW_SOURCE.indexOf('data-canvas-edge-overlay-host="true"');
    expect(marksHost).toBeGreaterThan(edgeHost);
    expect(marksHost).toBeLessThan(annotations);
    const overlaySource = readFileSync(resolve(process.cwd(), 'src/ui/canvas/overlay/TransientCanvasMarksOverlay.tsx'), 'utf8');
    expect(overlaySource).toContain('pointer-events-none absolute inset-0 z-[7]');
  });

  it('withholds the marks whenever they would describe unmeasured pixels', () => {
    // Every clause of §3.11's suppression rule, by name.
    const rule = CANVAS_VIEW_SOURCE.slice(
      CANVAS_VIEW_SOURCE.indexOf('const transientCanvasMarksVisible'),
      CANVAS_VIEW_SOURCE.indexOf('const comparisonValueText'),
    );
    expect(rule).toContain('!quickMaskActive');
    expect(rule).toContain('historyScrubPreview === null');
    expect(rule).toContain('!comparisonActive');
    expect(rule).toContain('transientCanvasMarksAreCurrentV1(transientCanvasMarks, document)');
  });

  it('registers the marks action on the canvas port and clears it by BOTH tokens', () => {
    expect(CANVAS_VIEW_SOURCE).toContain('      presentTransientCanvasMarks,');
    expect(CANVAS_VIEW_SOURCE).toContain('transientCanvasMarksMatchLeaseV1(held, request.ownerToken, request.leaseToken)');
    // The lease token is minted by the host, never taken from the caller.
    expect(CANVAS_VIEW_SOURCE).toContain('const leaseToken = `canvas-marks-${String(transientCanvasMarksLeaseRef.current)}`;');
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

/**
 * CR6b — the post-edit half of the same seam.
 *
 * Cut B adds no new canvas port: it rides the landed marks lease and the
 * landed checkpoint-diff call. What IS new is that activating a mark may open
 * the shipped human-only provenance reading, and these pin that the reading is
 * the only thing it may open.
 */
describe('CR6b post-edit marks seam', () => {
  it('derives the hotspots inside the ONE diff call, with no second readback', () => {
    const seam = CANVAS_VIEW_SOURCE.slice(
      CANVAS_VIEW_SOURCE.indexOf('const checkpointDiffImage = useCallback'),
      CANVAS_VIEW_SOURCE.indexOf('// This is the sole Canvas gateway for the first agent-owned raster'),
    );
    // One readback, then the component pass over the buffers it produced.
    expect(seam.match(/readPixelOnlyDocumentOutput\(/g)).toHaveLength(1);
    expect(seam).toContain('hotspots: { documentHeight: currentDocument.height, documentWidth: currentDocument.width }');
    expect(seam).toContain('hotspots: rasters.hotspots,');
    // Absent unless the caller asked: no geometry, no pass, no cost.
    expect(seam).toContain('...(hotspotsRequested');
  });

  it('opens the shipped human-only reading on activation, and nothing else', () => {
    const seam = CANVAS_VIEW_SOURCE.slice(
      CANVAS_VIEW_SOURCE.indexOf('const activateTransientCanvasMark = useCallback'),
      CANVAS_VIEW_SOURCE.indexOf('const comparisonValueText'),
    );
    expect(seam).toContain('held.onActivate(markId);');
    expect(seam).toContain('inspectPixelProvenanceAt(current, mark.anchor.x, mark.anchor.y, binding)');
    // A mark whose owner supplied no sidecar opens nothing at all.
    expect(seam).toContain('if (!binding) return;');
    // And a mark that no longer describes the frame on screen opens nothing.
    expect(seam).toContain('transientCanvasMarksAreCurrentV1(held, current)');
    // No execution route of any kind sits on this path.
    for (const banned of ['executeExact', 'applyAuto', 'pushHistory', 'setDocument']) {
      expect(seam.includes(banned)).toBe(false);
    }
  });

  it('carries the sidecar as a TYPE through the agent-agnostic marks module', () => {
    const painters = readFileSync(resolve(process.cwd(), 'src/ui/canvas/overlay/transientCanvasMarkPainters.ts'), 'utf8');
    // Type-only: the marks layer is erased of it at build time and gains no
    // runtime edge into the provenance chunk.
    expect(painters).toContain("import type { PixelProvenanceAgentStepBindingV1 } from '@/lib/pixelOps/pixelProvenance';");
    const values = [...painters.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)].map((match) => match[1] ?? '');
    expect(values).toEqual([]);
  });

  it('runs no inspection until a human activates a pin', () => {
    // The provenance module is still fetched only inside the activation path,
    // exactly as the shipped Inspect tool fetches it: ONE value-position
    // dynamic import, and no static one anywhere.
    expect(CANVAS_VIEW_SOURCE.match(/void import\('@\/lib\/pixelOps\/pixelProvenance'\)/g)).toHaveLength(1);
    // The only static edge is `import type`, which is erased at build time —
    // a value import here would put the 64-stage inspector in the boot chunk.
    expect(/^import\s+(?!type\b)[^;]*pixelOps\/pixelProvenance/m.test(CANVAS_VIEW_SOURCE)).toBe(false);
    expect(CANVAS_VIEW_SOURCE).toContain('import type { PixelProvenanceAgentStepBindingV1, PixelProvenanceResult }');
  });
});
