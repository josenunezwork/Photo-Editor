import { beforeEach, describe, expect, it, vi } from 'vitest';

import { materializeDocumentGeometryPlan, planDocumentGeometry, planPhotoPlacement } from '@/lib/document/documentGeometry';
import { holdMovedSavedSelections, publishPointMove } from '@/lib/document/canvasPointMoves';
import { publishUnevenMove } from '@/lib/document/unevenMove';
import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createFullSelection, createSelectionFromNormalizedMask } from '@/model/Selection';
import { reselectableSelection, useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';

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

  it('offers no Reselect once a flip or its Undo has moved the picture under the selection let go of', () => {
    const store = useEditorStore.getState;
    const letGo = () => { store().setSelectionDirect(createFullSelection(4, 3)); store().selectNone(); };
    store().setDocument(resourceFreeResizeSource());
    letGo();
    const before = store().document!;
    const plan = planDocumentGeometry(before, { kind: 'flip-horizontal' });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    const after = materializeDocumentGeometryPlan(plan, before)!;
    expect(reselectableSelection(store())).not.toBeNull();
    publishPointMove(plan, () => store().commitCompletedDocumentResourceCommand('Flip', before, after, vi.fn(), vi.fn(), undefined, 0));
    expect(reselectableSelection(store())).toBeNull();
    letGo();
    for (let step = 0; step < 3; step += 1) store().undo();
    expect(store().document).toBe(before);
    expect(reselectableSelection(store())).toBeNull();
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

  it('moves the saved selections with the photo in one publication, and brings the exact list back on Undo', () => {
    const store = useEditorStore.getState;
    store().setDocument(resourceFreeResizeSource());
    const mask = new Float32Array(12);
    mask.set([1, 1], 1);
    store().applySelection(createSelectionFromNormalizedMask(4, 3, mask), 'replace', 'Select');
    expect(store().saveActiveSelection('Cup')).toBe('saved');
    const before = store().document!;
    const saved = () => store().savedSelections[before.id]!;
    const savedBefore = saved();
    const plan = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    const after = materializeDocumentGeometryPlan(plan, before)!;
    const apart: string[] = [];
    const stop = useEditorStore.subscribe((state) => {
      if (state.document!.width !== state.savedSelections[before.id]![0]!.width) apart.push(state.document!.width.toString());
    });
    const token = store().acquireDocumentIsolation(before.id, { mode: 'strict' });
    publishPointMove(plan, () => store().commitCompletedDocumentResourceCommand('Rotate', before, after, vi.fn(), vi.fn(), undefined, 0, { isolationToken: token }));
    const published = store().document;
    store().releaseDocumentIsolation(token, () => store().document === published);
    const savedAfter = saved();
    const loadsWhereTheLiveOneLies = () => {
      const live = [...store().document!.selection!.data];
      expect(store().loadSavedSelection(savedBefore[0]!.id)).toBe('loaded');
      expect([...store().document!.selection!.data]).toEqual(live);
      store().undo();
    };
    loadsWhereTheLiveOneLies();
    store().undo();
    expect(saved()).toBe(savedBefore);
    loadsWhereTheLiveOneLies();
    expect(savedAfter).not.toBe(savedBefore);
    expect(apart).toEqual([]);
    stop();
  });

  it('moves them with a step that changes only the document, and empties them where no point keeps its place', () => {
    const store = useEditorStore.getState;
    store().setDocument(resourceFreeResizeSource());
    store().selectAll();
    store().saveActiveSelection('All');
    store().selectNone();
    const before = store().document!;
    const saved = () => store().savedSelections[before.id]![0]!;
    const kept = saved();
    const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 8, height: 3, anchor: 'bottom-right' });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    publishPointMove(plan, () => store().commitDocumentChange('Canvas size', before, plan.after));
    expect(saved()).toMatchObject({ width: 8, bounds: { x: 4, y: 0, w: 4, h: 3 } });
    store().undo();
    expect(saved()).toBe(kept);
    store().redo();
    expect(saved().bounds.x).toBe(4);
    store().undo();
    publishUnevenMove({ w: 2, h: 3 }, () => store().commitCompletedDocumentResourceCommand('Content-Aware Scale', before, { ...before, width: 2 }, vi.fn(), vi.fn()));
    expect(store().loadSavedSelection(kept.id)).toBe('empty');
    store().undo();
    expect(saved()).toBe(kept);
  });

  it('takes the list worked out ahead only while it is still about what the photo has saved', () => {
    const store = useEditorStore.getState;
    store().setDocument(resourceFreeResizeSource());
    store().selectAll();
    store().saveActiveSelection('All');
    const id = store().document!.id, ahead = store().savedSelections[id]!;
    const turn = () => {
      const before = store().document!, plan = planDocumentGeometry(before, { kind: 'rotate-90-cw' });
      if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
      const moved = plan.moveSavedSelections(ahead, { w: 4, h: 3 }, plan.selectionOperation);
      holdMovedSavedSelections(plan, ahead, moved);
      publishPointMove(plan, () => store().commitDocumentChange('Rotate', before, plan.after));
      return moved;
    };
    expect(turn()[0]).toBe(store().savedSelections[id]![0]);
    store().undo();
    store().saveActiveSelection('Saved since');
    turn();
    expect(store().savedSelections[id]!.map(({ name, width }) => [name, width])).toEqual([['All', 3], ['Saved since', 3]]);
  });

  it('follows a photo drawn anew inside a frame, scaled and turned', () => {
    const document = createDocument({ id: 'placed', name: 'Placed', width: 100, height: 60, layers: [] });
    const mask = Float32Array.from({ length: 6000 }, (_, at) => Number(at % 100 >= 70 && at % 100 < 80 && at >= 2000 && at < 3000));
    const record = createSavedSelection({ id: 'spot', name: 'Spot', selection: createSelectionFromNormalizedMask(100, 60, mask) })!;
    // The spot is 25 right of the point in the middle and 5 above it; a quarter turn to the right puts it 5 right and 25 below, twice as large.
    const plan = planPhotoPlacement(document, { angle: Math.PI / 2, center: { x: 50, y: 30 }, output: { w: 200, h: 200 }, scale: 2 })!;
    const middle = plan.mapPoint({ x: 75, y: 25 });
    expect([middle.x, middle.y].map(Math.round)).toEqual([110, 150]);
    const { bounds } = plan.moveSavedSelections([record], { w: 100, h: 60 }, plan.selectionOperation)[0]!;
    expect(Math.abs(bounds.x + bounds.w / 2 - 110)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds.y + bounds.h / 2 - 150)).toBeLessThanOrEqual(1);
    expect(planPhotoPlacement(document, { center: { x: 50, y: 30 }, output: { w: 100, h: 60 }, scale: 1 })).toBeNull();
  });

  it('puts the moved saved selections back on Redo', () => {
    const store = useEditorStore.getState;
    store().setDocument(resourceFreeResizeSource());
    store().selectAll();
    store().saveActiveSelection('All');
    const before = store().document!;
    const saved = () => store().savedSelections[before.id]!;
    const plan = planDocumentGeometry(before, { kind: 'crop', x: 1, y: 0, width: 2, height: 3 });
    if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
    publishPointMove(plan, () => store().commitCompletedDocumentResourceCommand('Crop', before, materializeDocumentGeometryPlan(plan, before)!, vi.fn(), vi.fn()));
    const savedAfter = saved();
    expect(savedAfter[0]).toMatchObject({ width: 2, height: 3, bounds: { x: 0, y: 0, w: 2, h: 3 } });
    store().undo();
    expect(saved()[0]!.width).toBe(4);
    store().redo();
    expect(saved()).toBe(savedAfter);
  });
});
