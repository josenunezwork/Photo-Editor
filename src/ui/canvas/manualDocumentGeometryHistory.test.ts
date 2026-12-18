import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';

const CANVAS_VIEW = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const INTERACTION_HOOK = readFileSync(new URL('./hooks/useCanvasInteraction.ts', import.meta.url), 'utf8');

beforeEach(() => useEditorStore.getState().setDocument(null));

function resourceFreeResizeSource() {
  return createDocument({
    id: 'resource-free-geometry',
    name: 'Resource-free geometry',
    width: 4,
    height: 3,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 3 })],
    activeLayerId: 'base',
  });
}

describe('manual document geometry history', () => {
  it('re-fits proportional Image Size changes and follows those dimensions through Undo and Redo', () => {
    const store = useEditorStore.getState;
    store().setCanvasSize({ width: 800, height: 600, dpr: 1 });
    store().setDocument(resourceFreeResizeSource());
    const before = store().document!;
    store().actualSize();
    const plan = planDocumentGeometry(before, { kind: 'scale-image', width: 8, height: 6 });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    const after = materializeDocumentGeometryPlan(plan, before)!;
    const token = store().acquireDocumentIsolation(before.id, { mode: 'strict' });
    const options = { isolationToken: token, fitViewportOnSizeChange: true };
    store().commitCompletedDocumentResourceCommand('Image Size', before, after, vi.fn(), vi.fn(), undefined, 0, options);
    const published = store().document;
    store().releaseDocumentIsolation(token, () => store().document === published);

    const fitted = (document: typeof before) => fitViewport(document, store().canvasSize);
    expect(store().viewport).toEqual(fitted(after));
    expect(store().history.undoStack).toHaveLength(1);
    store().undo();
    expect(store().document).toBe(before);
    expect(store().viewport).toEqual(fitted(before));
    store().redo();
    expect(store().viewport).toEqual(fitted(after));
    store().actualSize();
    const handHeldView = store().viewport;
    store().undo();
    expect(store().viewport).toBe(handHeldView);
  });

  it.each([
    { kind: 'rotate-90-cw', swapsAspect: true },
    { kind: 'rotate-90-ccw', swapsAspect: true },
    { kind: 'rotate-180', swapsAspect: false },
    { kind: 'flip-horizontal', swapsAspect: false },
    { kind: 'flip-vertical', swapsAspect: false },
  ] as const)('refits only on a changed aspect after $kind', ({ kind, swapsAspect }) => {
    const source = resourceFreeResizeSource();
    const store = useEditorStore.getState;
    store().setCanvasSize({ width: 800, height: 600, dpr: 1 });
    store().setDocument(source);
    const before = store().document!;
    store().actualSize();
    const originalView = store().viewport;
    const plan = planDocumentGeometry(before, { kind });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    const after = materializeDocumentGeometryPlan(plan, before)!;
    const fitted = (document: typeof before) => fitViewport(document, store().canvasSize);
    const options = { fitViewportOnAspectChange: true };
    const token = store().acquireDocumentIsolation(before.id, { mode: 'strict' });
    const witness = store().commitCompletedDocumentResourceCommand(
      'Reorient image', before, after, vi.fn(), vi.fn(), undefined, 0, { ...options, isolationToken: token },
    );
    const published = store().document;
    store().releaseDocumentIsolation(token, () => store().document === published);

    expect(witness).not.toBeNull();
    expect(store().viewport).toEqual(swapsAspect ? fitted(after) : originalView);
    expect(store().history.undoStack).toHaveLength(1);
    store().undo();
    expect(store().document).toBe(before);
    expect(store().viewport).toEqual(swapsAspect ? fitted(before) : originalView);
    store().redo();
    expect(store().viewport).toEqual(swapsAspect ? fitted(after) : originalView);
    store().actualSize();
    const handHeldView = store().viewport;
    store().undo();
    expect(store().viewport).toBe(handHeldView);
  });

  it('routes resource-free geometry through completed-resource history and keeps crop preflight interaction-free', () => {
    const resourceFreeBranch = CANVAS_VIEW.slice(
      CANVAS_VIEW.indexOf('if (work.beforePlan.length === 0)'),
      CANVAS_VIEW.indexOf('beforeBundle = runtime.captureAgentDocumentGeometryResources', CANVAS_VIEW.indexOf('if (work.beforePlan.length === 0)')),
    );
    expect(resourceFreeBranch).toContain('commitCompletedDocumentResourceCommand(');
    expect(resourceFreeBranch).not.toContain('captureAgentDocumentGeometryResources(');
    expect(resourceFreeBranch).not.toContain('transformDocumentGeometryResourceBundle(');

    const cropCommit = INTERACTION_HOOK.slice(
      INTERACTION_HOOK.indexOf('const commitCrop = useCallback'),
      INTERACTION_HOOK.indexOf('commitCropRef.current = commitCrop'),
    );
    const interactionStateStart = INTERACTION_HOOK.indexOf('const {\n    brushCursorRef,');
    const interactionState = INTERACTION_HOOK.slice(
      interactionStateStart,
      INTERACTION_HOOK.indexOf('  } = state;', interactionStateStart),
    );
    expect(interactionState).toContain('interactionRef,');
    const retireRef = cropCommit.indexOf('interactionRef.current = null');
    const retireState = cropCommit.indexOf('setInteraction(null)');
    const execute = cropCommit.indexOf('executeManualDocumentGeometry(operation)');
    expect(retireRef).toBeGreaterThanOrEqual(0);
    expect(retireRef).toBeLessThan(retireState);
    expect(retireState).toBeLessThan(execute);
  });

  it('says nothing on success for a geometry step its caller names (an Ask Keep says Kept on the photo itself)', () => {
    const manual = CANVAS_VIEW.slice(
      CANVAS_VIEW.indexOf('const executeManualDocumentGeometry = useCallback('),
      CANVAS_VIEW.indexOf('manualDocumentGeometryRef.current = (operation) => executeManualDocumentGeometry('),
    );
    const toasts = manual.split('\n').filter(line => line.includes('geometryEditSuccessMessage(operation)'));
    expect(toasts).toHaveLength(2);
    for (const line of toasts) expect(line.trim().startsWith('if (historyLabel === undefined) showDocumentEditSuccess(')).toBe(true);
  });

  it('replays a resource-free canvas resize through two History undo/redo cycles after isolation release', () => {
    useEditorStore.getState().setDocument(resourceFreeResizeSource());
    const before = useEditorStore.getState().document;
    if (!before) throw new Error('fixture source did not install');
    const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 6, height: 3, anchor: 'top-left' });
    expect(plan.kind).toBe('planned');
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    expect(planDocumentGeometryResources(plan).beforePlan).toHaveLength(0);
    const after = materializeDocumentGeometryPlan(plan, before);
    if (!after) throw new Error('fixture geometry plan could not materialize');

    const token = useEditorStore.getState().acquireDocumentIsolation(before.id, { mode: 'strict' });
    const redo = vi.fn();
    const undo = vi.fn();
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Canvas size', before, after, redo, undo, undefined, 0, { isolationToken: token },
    );
    const published = useEditorStore.getState().document;
    expect(witness).not.toBeNull();
    expect(published?.width).toBe(6);
    useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === published);

    for (let cycle = 0; cycle < 2; cycle += 1) {
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
      useEditorStore.getState().redo();
      // Initial publication and Redo independently bump the completed model,
      // so their immutable successors have equal values and distinct identities.
      expect(useEditorStore.getState().document).toStrictEqual(published);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    }
    expect(undo).toHaveBeenCalledTimes(2);
    expect(redo).toHaveBeenCalledTimes(2);
  });
});
