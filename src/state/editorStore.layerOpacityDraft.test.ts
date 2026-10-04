import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';

import { documentsSharePublishedLineage, useEditorStore } from './editorStore';
import { createHistoryState } from './history';

const subscriptions: Array<() => void> = [];
function begin() {
  const layerId = useEditorStore.getState().activeLayerId;
  if (!layerId) throw new Error('Expected an active layer.');
  const result = useEditorStore.getState().beginLayerOpacityChange(layerId);
  if (result.status !== 'started') throw new Error('Expected a layer opacity token.');
  return result.token;
}
function preview(opacity = 0.4) {
  const token = begin();
  expect(useEditorStore.getState().previewLayerOpacity(token, opacity).status).toBe('previewed');
  return token;
}
function opacity() { return useEditorStore.getState().document!.layers[0]!.opacity; }

beforeEach(() => useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Opacity source')));
afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
  const draft = useEditorStore.getState().opacityDraft;
  if (draft?.phase === 'active') useEditorStore.getState().cancelLayerOpacityChange(draft.token);
  const remaining = useEditorStore.getState().opacityDraft;
  if (remaining?.phase === 'conflict') useEditorStore.getState().keepLayerOpacityCurrentState(remaining.token);
});

describe('exact layer opacity ownership', () => {
  it('keeps retired tokens from previewing, settling or clearing a newer gesture', () => {
    const retired = preview();
    expect(useEditorStore.getState().cancelLayerOpacityChange(retired).status).toBe('cancelled');
    const current = preview(0.6);
    const state = useEditorStore.getState();
    expect(useEditorStore.getState().previewLayerOpacity(retired, 0.2)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().commitLayerOpacityChange(retired)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().cancelLayerOpacityChange(retired)).toEqual({ status: 'unchanged', undoReady: false });
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(retired).status).toBe('refused');
    expect(useEditorStore.getState().opacityDraft).toBe(state.opacityDraft);
    expect(useEditorStore.getState().document).toBe(state.document);
    expect(useEditorStore.getState().history).toBe(state.history);
    expect(useEditorStore.getState().commitLayerOpacityChange(current)).toEqual({ status: 'committed', undoReady: true });
  });

  it('cancels only its exact preimage without adding History', () => {
    const before = useEditorStore.getState();
    const token = preview();
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('cancelled');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().opacityDraft).toBeNull();
  });

  it('preserves an intervening rename and drops rollback authority before Keep', () => {
    const token = preview();
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Foreign rename');
    const foreign = useEditorStore.getState();
    expect(foreign.opacityDraft).toMatchObject({ phase: 'conflict', token });
    expect(foreign.opacityDraft).not.toHaveProperty('before');
    expect(foreign.opacityDraft).not.toHaveProperty('history');
    expect(useEditorStore.getState().commitLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(foreign.document);
    expect(useEditorStore.getState().history).toBe(foreign.history);
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(token).status).toBe('kept');
    expect(useEditorStore.getState().history).toBe(foreign.history);
    expect(opacity()).toBe(0.4);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.name).not.toBe('Foreign rename');
    expect(opacity()).toBe(0.4);
  });

  it('does not resurrect rollback after an active layer departure and return', () => {
    const source = useEditorStore.getState().document!;
    const other = createRasterLayer({ width: 4, height: 4, name: 'Other' });
    useEditorStore.getState().setDocument({ ...source, layers: [...source.layers, other] });
    const token = preview();
    useEditorStore.getState().setActiveLayer(other.id);
    useEditorStore.getState().setActiveLayer(source.activeLayerId!);
    const current = useEditorStore.getState().document;
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(current);
    expect(opacity()).toBe(0.4);
  });

  it('refuses raw same-id substitution without restoring old pixels or History', () => {
    const token = preview();
    const document = useEditorStore.getState().document!;
    const foreign = { ...document, name: 'Raw replacement' };
    useEditorStore.setState({ document: foreign });
    const history = useEditorStore.getState().history;
    expect(useEditorStore.getState().previewLayerOpacity(token, 0.1).status).toBe('conflict');
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(foreign);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('settles and undoes one gesture without traversing an older command', () => {
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Earlier rename');
    const before = useEditorStore.getState().document;
    preview();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().opacityDraft).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(opacity()).toBe(0.4);
    expect(useEditorStore.getState().document!.layers[0]!.name).toBe('Earlier rename');
  });

  it('refuses Redo and document/session replacement while the gesture is outstanding', () => {
    useEditorStore.getState().setLayerOpacity(useEditorStore.getState().activeLayerId!, 0.8);
    useEditorStore.getState().undo();
    const session = useEditorStore.getState().captureDocumentSession();
    preview();
    const current = useEditorStore.getState();
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(current.document);
    expect(useEditorStore.getState().history).toBe(current.history);
    expect(() => useEditorStore.getState().setDocument(createBlankDocument(4, 4))).toThrow(LAYER_OPACITY_DRAFT_COPY.blocked);
    expect(() => useEditorStore.getState().restoreDocumentSession(session)).toThrow(LAYER_OPACITY_DRAFT_COPY.blocked);
  });

  it('restores captured drafts as fresh inert recovery markers', () => {
    const token = preview();
    const session = useEditorStore.getState().captureDocumentSession();
    expect(useEditorStore.getState().cancelLayerOpacityChange(token).status).toBe('cancelled');
    useEditorStore.getState().restoreDocumentSession(session);
    const restored = useEditorStore.getState();
    expect(restored.opacityDraft?.phase).toBe('conflict');
    expect(restored.opacityDraft?.token).not.toBe(token);
    expect(restored.opacityDraft).not.toHaveProperty('before');
    if (!restored.opacityDraft) throw new Error('Expected a recovery marker.');
    expect(useEditorStore.getState().cancelLayerOpacityChange(restored.opacityDraft.token).status).toBe('conflict');
    expect(useEditorStore.getState().document).toBe(restored.document);
    expect(useEditorStore.getState().keepLayerOpacityCurrentState(restored.opacityDraft.token).status).toBe('kept');
    expect(opacity()).toBe(0.4);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps the exact command after a notification throws and never duplicates it', () => {
    const token = preview();
    subscriptions.push(useEditorStore.subscribe((state, previous) => {
      if (previous.opacityDraft && !state.opacityDraft && state.history !== previous.history) throw new Error('Observer failure');
    }));
    expect(useEditorStore.getState().commitLayerOpacityChange(token)).toEqual({ status: 'committed', undoReady: true });
    expect(useEditorStore.getState().commitLayerOpacityChange(token)).toEqual({ status: 'unchanged', undoReady: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('consumes Undo when a commit subscriber replaces the published source', () => {
    const token = preview();
    let replacement: ReturnType<typeof useEditorStore.getState>['document'] = null;
    subscriptions.push(useEditorStore.subscribe((state, previous) => {
      if (previous.opacityDraft?.token === token && !state.opacityDraft && state.history !== previous.history && !replacement) {
        replacement = { ...state.document!, name: 'Reentrant source' };
        useEditorStore.setState({ document: replacement });
      }
    }));
    useEditorStore.getState().undo();
    expect(replacement).not.toBeNull();
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(opacity()).toBe(0.4);
  });

  it('never reports Undo ready for a command trimmed at publication', () => {
    useEditorStore.setState({ history: createHistoryState(0) });
    const token = preview();
    const result = useEditorStore.getState().commitLayerOpacityChange(token);
    expect(result.undoReady).not.toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(opacity()).toBe(0.4);
  });

  it('keeps ordinary native command and active-layer lineage exact through Undo and Redo', () => {
    const opened = useEditorStore.getState().document!;
    const layerId = opened.activeLayerId!;
    useEditorStore.getState().setLayerName(layerId, 'Renamed');
    const renamed = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, renamed)).toBe(true);
    useEditorStore.getState().setActiveLayer(layerId);
    expect(documentsSharePublishedLineage(opened, useEditorStore.getState().document!)).toBe(true);
    useEditorStore.getState().undo();
    expect(documentsSharePublishedLineage(opened, useEditorStore.getState().document!)).toBe(true);
    useEditorStore.getState().redo();
    const redone = useEditorStore.getState().document!;
    expect(documentsSharePublishedLineage(opened, redone)).toBe(true);
    expect(documentsSharePublishedLineage(opened, { ...redone })).toBe(false);
  });
});
