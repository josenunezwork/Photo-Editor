import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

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
