/**
 * IMP33 — the store half of Direct Selection anchor editing.
 *
 * Three properties live here because they are decidable without a browser:
 *
 *  1. `vectorSelection` is reconciled by `updateVectorContent` after every
 *     committed edit, so a structural change (delete) can never leave the
 *     Inspector pointing at an anchor that no longer resolves.
 *  2. A run of anchor nudges committed with one `coalesceKey` and a retained
 *     `undoDocument` is ONE History entry whose undo restores the exact
 *     pre-run document — the vetted `updateVectorContent` exception to the
 *     "resource-backed edits leave undoDocument absent" rule. Native resource
 *     retention across coalescing is covered by editorStore.vectorPixels.browser.
 *  3. Coalescing only merges into an adjacent same-key entry, so an
 *     interleaved command splits the run instead of being swallowed by it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { deleteVectorAnchor, moveVectorAnchor } from '@/lib/vector/vectorPathEdit';
import type { Layer } from '@/model/Layer';

import { useEditorStore } from './editorStore';

const FILL = createVectorFill({ color: '#ff0000' });
const STROKE = createVectorStroke({ color: '#00ff00', width: 3, enabled: true });

/** Minimal canvas2d + Path2D stand-in so the vector rasterizer runs (node env). */
function installCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };

  globals.Path2D = class {
    moveTo(): void {}
    lineTo(): void {}
    bezierCurveTo(): void {}
    closePath(): void {}
  };
  globals.document = {
    createElement: () => {
      const canvas = { width: 1, height: 1, getContext: () => context };
      const context = {
        canvas,
        globalAlpha: 1,
        fillStyle: '#000000',
        strokeStyle: '#000000',
        lineWidth: 1,
        lineJoin: '',
        lineCap: '',
        clearRect: () => {},
        fill: () => {},
        stroke: () => {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          data: new Uint8ClampedArray(Math.max(4, width * height * 4)),
        }),
      };

      return canvas;
    },
  };
}

function removeCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };
  delete globals.document;
  delete globals.Path2D;
}

function activeLayer(): Layer {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function historyLabels(): string[] {
  return useEditorStore.getState().history.undoStack.map((command) => command.label);
}

function addedShapeLayerId(): string {
  useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
  return activeLayer().id;
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentStartContext: null, vectorSelection: null });
  useEditorStore.getState().newDocument(80, 60, 'transparent');
  useEditorStore.getState().clearHistory();
  installCanvasStub();
});

afterEach(removeCanvasStub);

describe('editorStore.vectorSelection', () => {
  it('stores and clears the selected anchor ref', () => {
    const ref = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 };

    useEditorStore.getState().setVectorSelection(ref);
    expect(useEditorStore.getState().vectorSelection).toBe(ref);

    useEditorStore.getState().setVectorSelection(null);
    expect(useEditorStore.getState().vectorSelection).toBeNull();
  });

  it('survives an edit that keeps the anchor resolvable', () => {
    const layerId = addedShapeLayerId();
    const content = activeLayer().vector;

    if (!content) throw new Error('Expected vector content');

    useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 });
    useEditorStore.getState().updateVectorContent(
      layerId,
      moveVectorAnchor(content, { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }, { x: 55, y: 12 }),
      'Move anchor',
    );

    expect(useEditorStore.getState().vectorSelection).toEqual({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 });
    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors[1]).toEqual({ x: 55, y: 12 });
  });

  it('reconciles to null when a structural edit removes the addressed anchor', () => {
    const layerId = addedShapeLayerId();
    const content = activeLayer().vector;

    if (!content) throw new Error('Expected vector content');

    // The rect has anchors 0..3; select the LAST one, then delete anchor 0 —
    // the positional index 3 no longer resolves in the 3-anchor result.
    useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 3 });
    const deleted = deleteVectorAnchor(content, { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 });

    if (!deleted) throw new Error('Expected the delete to succeed above the closed-subpath minimum');

    useEditorStore.getState().updateVectorContent(layerId, deleted, 'Delete anchor');

    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors).toHaveLength(3);
    expect(useEditorStore.getState().vectorSelection).toBeNull();
    expect(historyLabels()).toEqual(['Add shape layer', 'Delete anchor']);
  });
});

describe('editorStore.updateVectorContent nudge coalescing', () => {
  const REF = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 } as const;

  function nudgedContent(dx: number, dy: number) {
    const content = activeLayer().vector;

    if (!content) throw new Error('Expected vector content');

    const anchor = content.shapes[0]?.path.subpaths[0]?.anchors[0];

    if (!anchor) throw new Error('Expected an anchor');

    return moveVectorAnchor(content, REF, { x: anchor.x + dx, y: anchor.y + dy });
  }

  it('merges a run of same-key nudges into one entry that undoes to the pre-run document', () => {
    const layerId = addedShapeLayerId();
    const preRunDocument = useEditorStore.getState().document;

    if (!preRunDocument) throw new Error('Expected a document');

    const options = { coalesceKey: 'vector-nudge:test-run', undoDocument: preRunDocument };
    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(1, 0), 'Nudge anchor', options);
    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(1, 0), 'Nudge anchor', options);
    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(0, 10), 'Nudge anchor', options);

    expect(historyLabels()).toEqual(['Add shape layer', 'Nudge anchor']);
    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 12, y: 20 });

    useEditorStore.getState().undo();

    // One undo unwinds the WHOLE run, back to the exact retained document.
    expect(useEditorStore.getState().document).toBe(preRunDocument);
    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 10, y: 10 });

    useEditorStore.getState().redo();
    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 12, y: 20 });
  });

  it('does not merge across an interleaved command with a different key', () => {
    const layerId = addedShapeLayerId();
    const firstRunBefore = useEditorStore.getState().document;

    if (!firstRunBefore) throw new Error('Expected a document');

    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(1, 0), 'Nudge anchor', {
      coalesceKey: 'vector-nudge:run-a',
      undoDocument: firstRunBefore,
    });
    // An ordinary (un-keyed) edit lands between the runs.
    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(5, 0), 'Move anchor');

    const secondRunBefore = useEditorStore.getState().document;

    if (!secondRunBefore) throw new Error('Expected a document');

    useEditorStore.getState().updateVectorContent(layerId, nudgedContent(0, 1), 'Nudge anchor', {
      coalesceKey: 'vector-nudge:run-b',
      undoDocument: secondRunBefore,
    });

    expect(historyLabels()).toEqual(['Add shape layer', 'Nudge anchor', 'Move anchor', 'Nudge anchor']);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(secondRunBefore);
    expect(activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors[0]).toEqual({ x: 16, y: 10 });
  });
});
