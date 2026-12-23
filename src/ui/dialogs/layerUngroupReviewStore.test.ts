import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer } from '@/model/Layer';
import { projectLayerUngroup } from '@/lib/layer/layerUngroup';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { LAYER_UNGROUP_COPY as COPY } from './layerUngroupCopy';
import { closeLayerUngroupReview, requestLayerUngroupReview,
  useLayerUngroupReviewStore } from './layerUngroupReviewStore';
import { confirmLayerUngroupReview, ungroupFocusPublicationIsCurrent } from './layerUngroupReviewConfirm';

const nativeUngroup = useEditorStore.getState().ungroupLayer;
function fixture() {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: 'group' });
  const adjustment = createAdjustmentLayer({ id: 'adjustment', name: 'Tone', width: 10, height: 10,
    parentId: 'group', adjustmentScope: 'group', effects: [] });
  const group = createGroupLayer({ id: 'group', name: 'Treatment', width: 10, height: 10 });
  const other = createGroupLayer({ id: 'other', name: 'Other', width: 10, height: 10 });
  useEditorStore.getState().setDocument(createDocument({ name: 'Review', width: 10, height: 10,
    layers: [base, child, adjustment, group, other], activeLayerId: group.id }));
  useEditorStore.getState().setLayerSelection([group.id, child.id, other.id], group.id);
  const before = useEditorStore.getState();
  if (!before.document) throw new Error('Fixture did not install');
  return { ...before, document: before.document, base, child, adjustment, group, other };
}
function phase() { return useLayerUngroupReviewStore.getState().review?.phase; }

beforeEach(() => {
  closeLayerUngroupReview();
  useEditorStore.setState({ resourceBridge: null, automationIsolationQuarantine: null, ungroupLayer: nativeUngroup });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  closeLayerUngroupReview();
  useEditorStore.setState({ ungroupLayer: nativeUngroup });
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('exact Ungroup review publication', () => {
  it('publishes exactly the structural projection and surviving selection once', () => {
    const before = fixture(), expected = projectLayerUngroup(before.document, before.group.id);
    requestLayerUngroupReview(before.group.id);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useLayerUngroupReviewStore.getState().review?.impact.children).toEqual([
      COPY.pathPart(before.adjustment.name, 2), COPY.pathPart(before.child.name, 3),
    ]);
    expect(useLayerUngroupReviewStore.getState().review?.impact.inside).toContain(
      COPY.change(COPY.path([COPY.pathPart(before.group.name, 2), COPY.pathPart(before.adjustment.name, 1)]),
        COPY.scope('group'), COPY.scope('backdrop')));
    confirmLayerUngroupReview();
    const after = useEditorStore.getState();
    expect(phase()).toBe('applied');
    expect(after.document).toEqual(expected);
    // The selected top-level group hands its selection to the layers it released, topmost active.
    expect(after.selectedLayerIds).toEqual([before.child.id, before.adjustment.id, before.other.id]);
    expect(after.activeLayerId).toBe(before.adjustment.id);
    expect(after.history.undoStack).toHaveLength(1);
    expect(commandPublishedForDocument(after.document)).toBe(after.history.undoStack[0]);
    expect(ungroupFocusPublicationIsCurrent()).toBe(true);
    confirmLayerUngroupReview();
    expect(useEditorStore.getState().history).toBe(after.history);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(before.selectedLayerIds);
    expect(useEditorStore.getState().activeEditTarget).toEqual(before.activeEditTarget);
    expect(phase()).toBe('uncertain');
    expect(ungroupFocusPublicationIsCurrent()).toBe(false);
  });

  it('reports disabled treatment settings and preserves scalar facts after departure', () => {
    const before = fixture();
    const style = { ...createLayerStyle('drop-shadow'), enabled: false };
    useEditorStore.getState().setDocument({ ...before.document, layers: before.document.layers.map((layer) =>
      layer.id === before.group.id ? { ...layer, hasMask: true, maskEnabled: false, visible: false,
        opacity: 0.5, styles: [style], effects: [{ id: 'contrast', type: 'brightness-contrast', enabled: false, params: {} }] } : layer) });
    requestLayerUngroupReview(before.group.id);
    const impact = useLayerUngroupReviewStore.getState().review?.impact;
    expect(impact?.settings).toContain(COPY.mask + ' — ' + COPY.disabled);
    expect(impact?.settings).toContain(COPY.effect('Drop Shadow', false));
    expect(impact?.settings).toContain(COPY.visibility + ': ' + COPY.hidden);
    expect(impact?.settings).toContain(COPY.opacity + ': 50%');
    useEditorStore.getState().setDocument(null);
    expect(phase()).toBe('refused');
    expect(useLayerUngroupReviewStore.getState().review?.impact).toBe(impact);
  });

  it.each(['active', 'selection', 'target', 'epoch', 'history', 'revision', 'document'] as const)(
    'retires %s correspondence synchronously, including away and back', (departure) => {
      const before = fixture();
      requestLayerUngroupReview(before.group.id);
      if (departure === 'active') useEditorStore.setState({ activeLayerId: before.base.id });
      if (departure === 'selection') useEditorStore.setState({ selectedLayerIds: [...before.selectedLayerIds].reverse() });
      if (departure === 'target') useEditorStore.setState({ activeEditTarget: { kind: 'layer', layerId: before.child.id } });
      if (departure === 'epoch') useEditorStore.setState({ documentReplacementEpoch: before.documentReplacementEpoch + 1 });
      if (departure === 'history') useEditorStore.setState({ history: { ...before.history } });
      if (departure === 'revision') useEditorStore.setState({ document: { ...before.document, revision: before.document.revision + 1 } });
      if (departure === 'document') useEditorStore.setState({ document: null });
      expect(phase()).toBe('refused');
      useEditorStore.setState({ document: before.document, documentReplacementEpoch: before.documentReplacementEpoch,
        activeLayerId: before.activeLayerId, selectedLayerIds: before.selectedLayerIds,
        activeEditTarget: before.activeEditTarget, history: before.history });
      confirmLayerUngroupReview();
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      requestLayerUngroupReview(before.group.id);
      confirmLayerUngroupReview();
      expect(phase()).toBe('applied');
    });

  it('consumes the attempt before a reentrant native callback can repeat it', () => {
    const before = fixture(), callback = vi.fn((id: string) => {
      confirmLayerUngroupReview();
      nativeUngroup(id);
    });
    useEditorStore.setState({ ungroupLayer: callback });
    requestLayerUngroupReview(before.group.id);
    confirmLayerUngroupReview();
    expect(callback).toHaveBeenCalledOnce();
    expect(phase()).toBe('applied');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('does not let a restored consumed review replay a refused attempt', () => {
    const before = fixture(), callback = vi.fn();
    useEditorStore.setState({ ungroupLayer: callback });
    requestLayerUngroupReview(before.group.id);
    const review = useLayerUngroupReviewStore.getState().review;
    confirmLayerUngroupReview();
    expect(phase()).toBe('refused');
    useLayerUngroupReviewStore.setState({ review });
    confirmLayerUngroupReview();
    expect(callback).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBe(before.document);
  });

  it.each(['postimage', 'command', 'selection'] as const)('does not claim success from an incorrect %s', (corruption) => {
    const before = fixture();
    useEditorStore.setState({ ungroupLayer: (id) => {
      nativeUngroup(id);
      const after = useEditorStore.getState();
      if (corruption === 'postimage' && after.document) useEditorStore.setState({ document: { ...after.document, name: 'Unexpected document' } });
      if (corruption === 'command') useEditorStore.setState({ history: { ...after.history, undoStack: [] } });
      if (corruption === 'selection') useEditorStore.setState({ selectedLayerIds: [before.base.id] });
    } });
    requestLayerUngroupReview(before.group.id);
    confirmLayerUngroupReview();
    expect(phase()).toBe('uncertain');
    expect(ungroupFocusPublicationIsCurrent()).toBe(false);
    const after = useEditorStore.getState();
    confirmLayerUngroupReview();
    expect(useEditorStore.getState().document).toBe(after.document);
    expect(useEditorStore.getState().history).toBe(after.history);
  });

  it('keeps a proven applied result after a native subscriber throws', () => {
    const before = fixture();
    requestLayerUngroupReview(before.group.id);
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (state.document !== before.document) throw new Error('Post-publication observer failed');
    });
    try { confirmLayerUngroupReview(); } finally { unsubscribe(); }
    expect(phase()).toBe('applied');
    expect(useLayerUngroupReviewStore.getState().review?.message).toBe(COPY.applied);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('reports the proven result when the native call throws after publication', () => {
    const before = fixture();
    useEditorStore.setState({ ungroupLayer: (id) => { nativeUngroup(id); throw new Error('Additional update failed'); } });
    requestLayerUngroupReview(before.group.id);
    confirmLayerUngroupReview();
    expect(phase()).toBe('applied');
    expect(useLayerUngroupReviewStore.getState().review?.message).toBe(COPY.appliedFailure);
  });

  it('does not overwrite a newer request opened during the native call', () => {
    const before = fixture();
    useEditorStore.setState({ ungroupLayer: (id) => {
      nativeUngroup(id);
      requestLayerUngroupReview(before.other.id);
    } });
    requestLayerUngroupReview(before.group.id);
    confirmLayerUngroupReview();
    expect(useLayerUngroupReviewStore.getState().review).toMatchObject({ groupId: before.other.id, phase: 'review' });
    expect(ungroupFocusPublicationIsCurrent()).toBe(false);
  });
});
