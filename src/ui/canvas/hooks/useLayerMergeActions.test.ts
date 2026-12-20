// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { askAdjustmentPrint, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createBlankDocument, createDocument, type Document as EditorDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, OPEN_BLEND_IF_RANGE, type BlendIf } from '@/model/Layer';
import { buildLayerSequence, clippingBaseForLayer } from '@/model/LayerClipping';
import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askEarlierKeepNodes, readAskEarlierKeep } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';
import { forgetProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { resetRegionTileSpillStoreForTests } from '@/ui/canvas/pixelOps/regionTileSpillStore';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

/**
 * Reaching these refusals through the coordinator meant mounting CanvasView
 * against a WebGL2 compositor, so they were only ever read. As a hook with
 * ports the merge family's two fail-closed branches — no selection, no engine —
 * are directly addressable (ADR 0068 §4.5).
 */
function ports(overrides: Partial<LayerMergeActionsPorts> = {}): LayerMergeActionsPorts {
  return {
    commitCompletedDocumentResourceCommand: vi.fn(() => null),
    commitCropRef: { current: null },
    compositorRef: { current: null },
    deferHeavyWork: vi.fn(async () => {}),
    showToast: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  useEditorStore.setState({ document: null });
});

describe('useLayerMergeActions', () => {
  describe('a saved photo with an earlier Ask Keep', () => {
    function openRememberedPhoto() {
      const base = createBlankDocument(16, 8, 'Photo');
      const warmth: AdjustmentNode = { id: 'reopened-warmth', type: 'color-temperature', enabled: true, params: { temperature: 0.24, tint: 0 } };
      const document = { ...base, layers: [{ ...base.layers[0]!, effects: [warmth] }] };
      const project = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [
        { id: 'photo', title: 'Photo', width: 16, height: 8, layerCount: 1, thumbnail: null,
          source: { kind: 'snapshot' as const, tileDocumentId: 'saved-photo' }, addedAt: 1 },
      ] };
      useLibraryStore.setState({ projects: [project] });
      useEditorStore.getState().setDocument(document);
      rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
      const key = askPhotoConversationKey(project.id, project.createdAt, 'photo');
      recordAskPhotoKeep(key, {
        visit: 'first', wordings: ['warmer'],
        effects: [{ id: 'original-warmth', type: warmth.type, print: askAdjustmentPrint(warmth) }],
        operations: [{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 } }],
      });
      return { key, document, warmth, close: () => {
        forgetProjectDocumentLink(document.id);
        useEditorStore.getState().setDocument(null);
        useLibraryStore.setState({ projects: [] });
        localStorage.clear();
      } };
    }

    function interpret(text: string, key: string) {
      const attempt = creativeAssignmentAttemptFixtureV1();
      const result = interpretCreativeAssignmentLocallyV1({
        attempt, brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
        text, scope: { kind: 'whole-photo' }, currentDraft: null,
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: attempt.source.sourceDigest, operations: [], regions: [], protection: null },
        conversation: { lastChange: null, lastStep: null, earlierKeep: readAskEarlierKeep(key, useEditorStore.getState().document) },
      });
      expect(result.code).toBe('interpreted');
      if (result.code !== 'interpreted') throw new Error(result.reason);
      return result;
    }

    function flattenWithMenu() {
      const compositor = { invalidate: vi.fn(), readCompositePixelsSrgb: vi.fn(() => ({
        width: 16, height: 8, data: new Uint8Array(16 * 8 * 4),
      })), uploadPixelsToLayer: vi.fn() } as unknown as Compositor;
      const { result } = renderHook(() => useLayerMergeActions(ports({
        compositorRef: { current: compositor },
        commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
      })));
      result.current.flattenImage();
    }

    it.each(['same as before', 'a bit warmer than last time'])('reads “%s” from the pixels after menu Flatten Image', async (words) => {
      const { key, close } = openRememberedPhoto();
      try {
        flattenWithMenu();
        const state = useEditorStore.getState();
        expect(state.history.undoStack.map(command => command.label)).toEqual(['Flatten image']);
        expect(state.document?.layers.map(layer => layer.effects)).toEqual([[]]);
        await waitFor(() => expect(readAskEarlierKeep(key, state.document)?.baked).toBe(true));
        const planned = interpret(words, key);
        if (words === 'same as before') {
          expect(planned.graph.operations).toEqual([]);
          expect(planned.brief.clauses[0]?.support).toBe('already-satisfied');
        } else {
          expect(planned.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 160 }]);
        }
        expect(askEarlierKeepNodes(key, state.document)).toBeNull();
        state.undo();
        expect(askEarlierKeepNodes(key, useEditorStore.getState().document)).toHaveLength(1);
        state.redo();
        state.clearHistory();
        expect(readAskEarlierKeep(key, useEditorStore.getState().document)?.onPhoto).toBe(true);
      } finally { close(); }
    });

    it.each(['delete', 'disable'] as const)('does not treat the look as baked when Undo restores the node and the person then chooses to %s it', async (action) => {
      const { key, document, warmth, close } = openRememberedPhoto();
      try {
        flattenWithMenu();
        await waitFor(() => expect(readAskEarlierKeep(key, useEditorStore.getState().document)?.baked).toBe(true));
        const state = useEditorStore.getState();
        state.undo();
        const layer = document.layers[0]!.id;
        if (action === 'delete') {
          state.deleteEffect(layer, warmth.id);
          expect(readAskEarlierKeep(key, useEditorStore.getState().document)).toMatchObject({ onPhoto: false });
          expect(interpret('same as before', key).graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
        } else {
          state.toggleEffect(layer, warmth.id);
          expect(readAskEarlierKeep(key, useEditorStore.getState().document)).toBeNull();
        }
      } finally { close(); }
    });

    it('processes rapid Flatten, Undo, and Redo in publication order', async () => {
      const { key, document, warmth, close } = openRememberedPhoto();
      try {
        flattenWithMenu();
        const state = useEditorStore.getState();
        state.undo();
        state.redo();
        await waitFor(() => expect(readAskEarlierKeep(key, useEditorStore.getState().document)?.baked).toBe(true));
        state.undo();
        state.deleteEffect(document.layers[0]!.id, warmth.id);
        expect(interpret('same as before', key).graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
      } finally { close(); }
    });

    it('ignores the baked look when the original project snapshot is reopened after discarding Flatten Image', async () => {
      const { key, document, warmth, close } = openRememberedPhoto();
      try {
        flattenWithMenu();
        await waitFor(() => expect(readAskEarlierKeep(key, useEditorStore.getState().document)?.baked).toBe(true));
        const reopened = { ...document, id: 'fresh-runtime-id' };
        rememberProjectDocumentLink(reopened.id, { projectId: 'project', refId: 'photo', tileDocumentIdAtOpen: 'saved-photo' });
        try {
          useEditorStore.getState().setDocument(reopened);
          useEditorStore.getState().deleteEffect(reopened.layers[0]!.id, warmth.id);
          expect(interpret('same as before', key).graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
        } finally { forgetProjectDocumentLink(reopened.id); }
      } finally { close(); }
    });

    it('lets Redo notify later History listeners when a linked project lookup throws', async () => {
      const { key, close } = openRememberedPhoto();
      try {
        flattenWithMenu();
        await waitFor(() => expect(readAskEarlierKeep(key, useEditorStore.getState().document)?.baked).toBe(true));
        const state = useEditorStore.getState();
        state.undo();
        const lookup = vi.spyOn(useLibraryStore, 'getState').mockImplementationOnce(() => { throw new Error('Library unavailable'); });
        const published = vi.fn();
        const unsubscribe = useEditorStore.subscribe((next, previous) => {
          if (next.history !== previous.history && next.history.undoStack.at(-1)?.label === 'Flatten image') published();
        });
        try {
          expect(state.redo).not.toThrow();
          expect(lookup).toHaveBeenCalled();
          expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Flatten image');
          expect(published).toHaveBeenCalledOnce();
        } finally { unsubscribe(); lookup.mockRestore(); }
      } finally { close(); }
    });

    it('still offers the saved look after an ordinary effect removal', () => {
      const { key, document, warmth, close } = openRememberedPhoto();
      try {
        useEditorStore.getState().deleteEffect(document.layers[0]!.id, warmth.id);
        expect(interpret('same as before', key).graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
      } finally { close(); }
    });
  });

  it('refuses a crop with no selection, and never reaches the interaction hook s crop commit', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Crop') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(showToast).toHaveBeenCalledWith('No active selection to crop.', 'error');
    expect(commitCrop).not.toHaveBeenCalled();
  });

  it('refuses a crop with no document at all, with the same sentence', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    useEditorStore.setState({ document: null });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(showToast).toHaveBeenCalledWith('No active selection to crop.', 'error');
    expect(commitCrop).not.toHaveBeenCalled();
  });

  it('hands the selection s exact bounds to the crop commit, and says nothing', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    const document = createBlankDocument(64, 48, 'Crop');
    const bounds: RectShape = { x: 4, y: 6, w: 20, h: 10 };
    useEditorStore.setState({
      document: { ...document, selection: { ...(document.selection ?? {}), bounds } } as unknown as EditorDocument,
    });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(commitCrop).toHaveBeenCalledWith({ x: 4, y: 6, w: 20, h: 10 });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('is a silent no-op for flatten, stamp and merge down while the engine is still starting', () => {
    const commitCompletedDocumentResourceCommand = vi.fn(() => null);
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'No engine') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCompletedDocumentResourceCommand, showToast })));

    result.current.flattenImage();
    result.current.stampVisible();
    result.current.mergeDown();

    // No toast: a compositor that has not finished starting is not a user error,
    // and the menu items are disabled in that window anyway.
    expect(showToast).not.toHaveBeenCalled();
    expect(commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
  });

  it('says why a multi-layer merge is unavailable, and defers no heavy work for it', async () => {
    const deferHeavyWork = vi.fn(async () => {});
    const showToast = vi.fn();
    const compositorRef: { current: Compositor | null } = { current: { invalidate: vi.fn() } as unknown as Compositor };
    // A blank document has one layer, so no merge set can be assembled.
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Merge'), selectedLayerIds: [] });
    const { result } = renderHook(() => useLayerMergeActions(ports({ compositorRef, deferHeavyWork, showToast })));

    await result.current.runMultiLayerMerge('exposure-fusion');

    expect(deferHeavyWork).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('starts no multi-layer merge at all while the engine is still starting', async () => {
    const deferHeavyWork = vi.fn(async () => {});
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Merge') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ deferHeavyWork, showToast })));

    await result.current.runMultiLayerMerge('exposure-fusion');

    expect(deferHeavyWork).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  describe('mergeDown', () => {
    function runMergeDown(document: EditorDocument) {
      let capturedPreview = null as EditorDocument | null;
      const compositor = {
        invalidate: vi.fn(),
        readCompositePixelsSrgb: vi.fn((target: EditorDocument) => {
          capturedPreview = target;
          return { width: target.width, height: target.height, data: new Uint8Array(target.width * target.height * 4) };
        }),
        uploadPixelsToLayer: vi.fn(),
      } as unknown as Compositor;
      useEditorStore.getState().setDocument(document);
      const { result } = renderHook(() => useLayerMergeActions(ports({
        compositorRef: { current: compositor },
        commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
      })));
      result.current.mergeDown();
      return { capturedPreview, compositor };
    }

    it('refuses to merge into a locked lower layer, and writes no History', () => {
      const lower = { ...createRasterLayer({ id: 'lower', name: 'Lower', width: 16, height: 8 }), locked: true };
      const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 16, height: 8 });
      const document = createDocument({ name: 'Locked', width: 16, height: 8, layers: [lower, upper], activeLayerId: upper.id });
      const showToast = vi.fn();
      const compositor = { invalidate: vi.fn(), readCompositePixelsSrgb: vi.fn(), uploadPixelsToLayer: vi.fn() } as unknown as Compositor;
      useEditorStore.getState().setDocument(document);
      const { result } = renderHook(() => useLayerMergeActions(ports({
        compositorRef: { current: compositor },
        commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
        showToast,
      })));

      result.current.mergeDown();

      expect(showToast).toHaveBeenCalledWith('Unlock “Lower” first to merge down.', 'error');
      expect(compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.undoStack).toEqual([]);
      expect(useEditorStore.getState().document?.layers.map((layer) => layer.id)).toEqual(['lower', 'upper']);
    });

    it('re-roots grouped siblings during readback and keeps the merged layer in the group with single-step Undo', () => {
      const group = createGroupLayer({ id: 'group-1', name: 'Product', width: 16, height: 8 });
      const lower = createRasterLayer({ id: 'cutout', name: 'Cutout', width: 16, height: 8, parentId: group.id });
      const active = createRasterLayer({ id: 'retouch', name: 'Retouch', width: 16, height: 8, parentId: group.id });
      const document = createDocument({
        name: 'Grouped',
        width: 16,
        height: 8,
        layers: [group, lower, active],
        activeLayerId: active.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      // Compositor filters `parentId === null` roots first; non-null parentIds would yield an empty frame.
      expect(capturedPreview!.layers.map((layer) => ({
        id: layer.id,
        parentId: layer.parentId,
        clipToBelow: layer.clipToBelow,
      }))).toEqual([
        { id: lower.id, parentId: null, clipToBelow: false },
        { id: active.id, parentId: null, clipToBelow: false },
      ]);

      const state = useEditorStore.getState();
      expect(state.history.undoStack.map((command) => command.label)).toEqual(['Merge down']);
      const merged = state.document?.layers.find((layer) => layer.name === 'Cutout merged');
      expect(merged).toMatchObject({ parentId: group.id, clipToBelow: false });
      expect(state.document?.layers.map((layer) => layer.id)).toEqual([group.id, merged!.id]);

      state.undo();
      expect(useEditorStore.getState().document?.layers.map((layer) => ({
        id: layer.id,
        parentId: layer.parentId,
      }))).toEqual([
        { id: group.id, parentId: null },
        { id: lower.id, parentId: group.id },
        { id: active.id, parentId: group.id },
      ]);
    });

    it('remaps a grouped adjustment layer scope from group to backdrop in the isolated preview document', () => {
      const group = createGroupLayer({ id: 'group-1', name: 'Product', width: 16, height: 8 });
      const lower = createRasterLayer({ id: 'cutout', name: 'Cutout', width: 16, height: 8, parentId: group.id });
      const adjustment = createAdjustmentLayer({
        id: 'grade',
        name: 'Grade',
        width: 16,
        height: 8,
        parentId: group.id,
        adjustmentScope: 'group',
        effects: [{ id: 'exp-1', type: 'exposure', enabled: true, params: { exposure: 0.5 } }],
      });
      const document = createDocument({
        name: 'Grouped adjustment',
        width: 16,
        height: 8,
        layers: [group, lower, adjustment],
        activeLayerId: adjustment.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      expect(capturedPreview!.layers[0]).toMatchObject({ id: lower.id, parentId: null, clipToBelow: false });
      expect(capturedPreview!.layers[1]).toMatchObject({
        id: adjustment.id,
        parentId: null,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
      });
      const merged = useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Cutout merged');
      expect(merged).toMatchObject({ parentId: group.id, clipToBelow: false });
    });

    it('keeps active clipped to lower during preview when merging a clipped layer directly into its base inside a group', () => {
      const group = createGroupLayer({ id: 'group-1', name: 'Product', width: 16, height: 8 });
      const base = createRasterLayer({ id: 'base', name: 'Base', width: 16, height: 8, parentId: group.id });
      const clippedAdj = createAdjustmentLayer({
        id: 'tone',
        name: 'Tone',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
        adjustmentScope: 'clipping-base',
        effects: [{ id: 'exp-1', type: 'exposure', enabled: true, params: { exposure: 0.3 } }],
      });
      const aboveClipped = createRasterLayer({
        id: 'shine',
        name: 'Shine',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
      });
      const document = createDocument({
        name: 'Clipped into base',
        width: 16,
        height: 8,
        layers: [group, base, clippedAdj, aboveClipped],
        activeLayerId: clippedAdj.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      expect(capturedPreview!.layers[0]).toMatchObject({ id: base.id, parentId: null, clipToBelow: false });
      expect(capturedPreview!.layers[1]).toMatchObject({
        id: clippedAdj.id,
        parentId: null,
        clipToBelow: true,
        adjustmentScope: 'clipping-base',
      });
      expect(buildLayerSequence(capturedPreview!.layers)).toEqual([
        { kind: 'clipping-run', base: capturedPreview!.layers[0], clipped: [capturedPreview!.layers[1]] },
      ]);

      const after = useEditorStore.getState().document!;
      const merged = after.layers.find((layer) => layer.name === 'Base merged');
      expect(merged).toMatchObject({ parentId: group.id, clipToBelow: false });
      expect(clippingBaseForLayer(after.layers, aboveClipped.id)?.id).toBe(merged!.id);
    });

    it('preserves clipToBelow on mergedLayer and does not clip active to lower when merging two clipped siblings', () => {
      const group = createGroupLayer({ id: 'group-1', name: 'Product', width: 16, height: 8 });
      const base = createRasterLayer({ id: 'base', name: 'Base', width: 16, height: 8, parentId: group.id });
      const lower = createRasterLayer({
        id: 'shadow',
        name: 'Shadow',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
      });
      const active = createRasterLayer({
        id: 'highlight',
        name: 'Highlight',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
      });
      const above = createRasterLayer({
        id: 'tint',
        name: 'Tint',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
      });
      const document = createDocument({
        name: 'Clipped pair',
        width: 16,
        height: 8,
        layers: [group, base, lower, active, above],
        activeLayerId: active.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      // Neither layer is the clipping base of the other (both clip to `base` below them),
      // so the preview must composite them as two ordinary layers without masking `active` to `lower`'s alpha.
      expect(capturedPreview!.layers.map((layer) => ({
        id: layer.id,
        parentId: layer.parentId,
        clipToBelow: layer.clipToBelow,
      }))).toEqual([
        { id: lower.id, parentId: null, clipToBelow: false },
        { id: active.id, parentId: null, clipToBelow: false },
      ]);
      expect(buildLayerSequence(capturedPreview!.layers)).toEqual([
        { kind: 'layer', layer: capturedPreview!.layers[0] },
        { kind: 'layer', layer: capturedPreview!.layers[1] },
      ]);

      const state = useEditorStore.getState();
      const after = state.document!;
      const merged = after.layers.find((layer) => layer.name === 'Shadow merged');
      expect(merged).toMatchObject({ parentId: group.id, clipToBelow: true });
      expect(clippingBaseForLayer(after.layers, merged!.id)?.id).toBe(base.id);
      expect(clippingBaseForLayer(after.layers, above.id)?.id).toBe(base.id);

      state.undo();
      const restored = useEditorStore.getState().document!;
      expect(restored.layers.map((layer) => ({
        id: layer.id,
        parentId: layer.parentId,
        clipToBelow: layer.clipToBelow,
      }))).toEqual([
        { id: group.id, parentId: null, clipToBelow: false },
        { id: base.id, parentId: group.id, clipToBelow: false },
        { id: lower.id, parentId: group.id, clipToBelow: true },
        { id: active.id, parentId: group.id, clipToBelow: true },
        { id: above.id, parentId: group.id, clipToBelow: true },
      ]);
    });

    it('remaps adjustmentScope to backdrop when merging a clipped adjustment down into a clipped raster sibling', () => {
      const base = createRasterLayer({ id: 'base', name: 'Base', width: 16, height: 8 });
      const lower = createRasterLayer({ id: 'shadow', name: 'Shadow', width: 16, height: 8, clipToBelow: true });
      const active = createAdjustmentLayer({
        id: 'grade',
        name: 'Grade',
        width: 16,
        height: 8,
        clipToBelow: true,
        adjustmentScope: 'clipping-base',
        effects: [{ id: 'exp-1', type: 'exposure', enabled: true, params: { exposure: 0.25 } }],
      });
      const document = createDocument({
        name: 'Clipped adjustment into clipped raster',
        width: 16,
        height: 8,
        layers: [base, lower, active],
        activeLayerId: active.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      expect(capturedPreview!.layers[0]).toMatchObject({ id: lower.id, parentId: null, clipToBelow: false });
      expect(capturedPreview!.layers[1]).toMatchObject({
        id: active.id,
        parentId: null,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
      });
      const after = useEditorStore.getState().document!;
      const merged = after.layers.find((layer) => layer.name === 'Shadow merged');
      expect(merged).toMatchObject({ parentId: null, clipToBelow: true });
      expect(clippingBaseForLayer(after.layers, merged!.id)?.id).toBe(base.id);
    });

    it('isolates and preserves the clipping base blend mode, opacity, and Blend If when merging a clipped layer into its base', () => {
      const blendIf: BlendIf = {
        channel: 'gray',
        thisLayer: OPEN_BLEND_IF_RANGE,
        underlying: { blackFull: 20, blackFade: 40, whiteFade: 255, whiteFull: 255 },
      };
      const group = createGroupLayer({ id: 'group-1', name: 'Product', width: 16, height: 8 });
      const base = createRasterLayer({
        id: 'base',
        name: 'Base',
        width: 16,
        height: 8,
        parentId: group.id,
        blendMode: 'multiply',
        opacity: 0.6,
        blendIf,
        hasMask: true,
        maskEnabled: true,
      });
      const clipped = createRasterLayer({
        id: 'retouch',
        name: 'Retouch',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
        blendMode: 'screen',
        opacity: 0.8,
        hasMask: true,
        maskEnabled: true,
      });
      const aboveClipped = createRasterLayer({
        id: 'shine',
        name: 'Shine',
        width: 16,
        height: 8,
        parentId: group.id,
        clipToBelow: true,
      });
      const document = createDocument({
        name: 'Styled clipping base',
        width: 16,
        height: 8,
        layers: [group, base, clipped, aboveClipped],
        activeLayerId: clipped.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      expect(capturedPreview!.layers[0]).toMatchObject({
        id: base.id,
        parentId: null,
        clipToBelow: false,
        blendMode: 'normal',
        opacity: 1,
        blendIf: undefined,
        hasMask: true,
        maskEnabled: true,
      });
      expect(capturedPreview!.layers[1]).toMatchObject({
        id: clipped.id,
        parentId: null,
        clipToBelow: true,
        blendMode: 'screen',
        opacity: 0.8,
        hasMask: true,
        maskEnabled: true,
      });

      const state = useEditorStore.getState();
      expect(state.history.undoStack.map((command) => command.label)).toEqual(['Merge down']);
      const after = state.document!;
      const merged = after.layers.find((layer) => layer.name === 'Base merged');
      expect(merged).toMatchObject({
        parentId: group.id,
        clipToBelow: false,
        blendMode: 'multiply',
        opacity: 0.6,
        blendIf,
        hasMask: false,
      });
      expect(clippingBaseForLayer(after.layers, aboveClipped.id)?.id).toBe(merged!.id);

      state.undo();
      const restored = useEditorStore.getState().document!;
      expect(restored.activeLayerId).toBe(clipped.id);
      expect(restored.layers).toEqual(document.layers);
    });

    it('preserves non-normal blend mode and opacity when merging a clipped adjustment into a clipped raster sibling', () => {
      const base = createRasterLayer({ id: 'base', name: 'Base', width: 16, height: 8 });
      const lower = createRasterLayer({
        id: 'shadow',
        name: 'Shadow',
        width: 16,
        height: 8,
        clipToBelow: true,
        blendMode: 'multiply',
        opacity: 0.5,
      });
      const active = createAdjustmentLayer({
        id: 'grade',
        name: 'Grade',
        width: 16,
        height: 8,
        clipToBelow: true,
        adjustmentScope: 'clipping-base',
        effects: [{ id: 'exp-1', type: 'exposure', enabled: true, params: { exposure: 0.25 } }],
      });
      const document = createDocument({
        name: 'Clipped adjustment into multiply shadow',
        width: 16,
        height: 8,
        layers: [base, lower, active],
        activeLayerId: active.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview!.layers[0]).toMatchObject({
        id: lower.id,
        parentId: null,
        clipToBelow: false,
        blendMode: 'normal',
        opacity: 1,
      });
      expect(capturedPreview!.layers[1]).toMatchObject({
        id: active.id,
        parentId: null,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
      });
      const merged = useEditorStore.getState().document!.layers.find((layer) => layer.name === 'Shadow merged');
      expect(merged).toMatchObject({
        parentId: null,
        clipToBelow: true,
        blendMode: 'multiply',
        opacity: 0.5,
      });
    });

    it('preserves the sole visible layer blend mode and opacity when the other layer is hidden', () => {
      const lowerVisible = createRasterLayer({
        id: 'lower',
        name: 'Multiply Pass',
        width: 16,
        height: 8,
        blendMode: 'multiply',
        opacity: 0.5,
      });
      const hiddenActive = createRasterLayer({
        id: 'hidden-active',
        name: 'Notes',
        width: 16,
        height: 8,
        visible: false,
      });
      const docHiddenActive = createDocument({
        name: 'Hidden active',
        width: 16,
        height: 8,
        layers: [lowerVisible, hiddenActive],
        activeLayerId: hiddenActive.id,
      });

      const first = runMergeDown(docHiddenActive);
      expect(first.capturedPreview!.layers[0]).toMatchObject({
        id: lowerVisible.id,
        blendMode: 'normal',
        opacity: 1,
      });
      expect(useEditorStore.getState().document!.layers[0]).toMatchObject({
        name: 'Multiply Pass merged',
        blendMode: 'multiply',
        opacity: 0.5,
      });

      const hiddenLower = createRasterLayer({
        id: 'hidden-lower',
        name: 'Hidden Base',
        width: 16,
        height: 8,
        visible: false,
      });
      const visibleActive = createRasterLayer({
        id: 'visible-active',
        name: 'Glow',
        width: 16,
        height: 8,
        blendMode: 'screen',
        opacity: 0.7,
      });
      const docHiddenLower = createDocument({
        name: 'Hidden lower',
        width: 16,
        height: 8,
        layers: [hiddenLower, visibleActive],
        activeLayerId: visibleActive.id,
      });

      const second = runMergeDown(docHiddenLower);
      expect(second.capturedPreview!.layers[0]).toMatchObject({ id: hiddenLower.id, visible: false });
      expect(second.capturedPreview!.layers[1]).toMatchObject({
        id: visibleActive.id,
        blendMode: 'normal',
        opacity: 1,
      });
      expect(useEditorStore.getState().document!.layers[0]).toMatchObject({
        name: 'Hidden Base merged',
        blendMode: 'screen',
        opacity: 0.7,
      });

      const hiddenClipBase = createRasterLayer({
        id: 'hidden-clip-base',
        name: 'Hidden Cutout',
        width: 16,
        height: 8,
        visible: false,
        blendMode: 'multiply',
        opacity: 0.4,
      });
      const clippedVisible = createRasterLayer({
        id: 'clipped-visible',
        name: 'Clipped Paint',
        width: 16,
        height: 8,
        clipToBelow: true,
        blendMode: 'screen',
        opacity: 0.8,
      });
      const docHiddenClipBase = createDocument({
        name: 'Hidden clipping base',
        width: 16,
        height: 8,
        layers: [hiddenClipBase, clippedVisible],
        activeLayerId: clippedVisible.id,
      });

      const third = runMergeDown(docHiddenClipBase);
      expect(third.capturedPreview!.layers[0]).toMatchObject({ id: hiddenClipBase.id, visible: false });
      expect(third.capturedPreview!.layers[1]).toMatchObject({
        id: clippedVisible.id,
        clipToBelow: true,
        blendMode: 'screen',
        opacity: 0.8,
      });
      expect(useEditorStore.getState().document!.layers[0]).toMatchObject({
        name: 'Hidden Cutout merged',
        blendMode: 'normal',
        opacity: 1,
      });
    });

    it('keeps ordinary ungrouped unclipped mergeDown behavior unchanged', () => {
      const lower = createRasterLayer({ id: 'bg', name: 'Background', width: 16, height: 8 });
      const active = createRasterLayer({ id: 'fg', name: 'Foreground', width: 16, height: 8 });
      const document = createDocument({
        name: 'Plain',
        width: 16,
        height: 8,
        layers: [lower, active],
        activeLayerId: active.id,
      });

      const { capturedPreview } = runMergeDown(document);

      expect(capturedPreview).not.toBeNull();
      expect(capturedPreview!.layers).toEqual([lower, active]);
      const after = useEditorStore.getState().document!;
      expect(after.layers).toHaveLength(1);
      expect(after.layers[0]).toMatchObject({
        name: 'Background merged',
        parentId: null,
        clipToBelow: false,
      });
    });
  });

  describe('exact quality, async >4 MP readback, and spillable Undo for Flatten, Stamp, and Merge Down', () => {
    function installMemoryOpfs() {
      const files = new Map<string, Uint8Array>();
      const directory = {
        getDirectoryHandle: async () => directory,
        getFileHandle: async (name: string, options?: { create?: boolean }) => {
          if (!options?.create && !files.has(name)) {
            throw new Error(`Missing OPFS file ${name}`);
          }
          let pending = new Uint8Array(0);
          return {
            createWritable: async () => ({
              write: async (data: Uint8Array) => { pending = data.slice(); },
              close: async () => { files.set(name, pending); },
              abort: async () => {},
            }),
            getFile: async () => ({
              arrayBuffer: async () => {
                const stored = files.get(name);
                if (!stored) throw new Error(`Missing OPFS file ${name}`);
                return stored.buffer.slice(stored.byteOffset, stored.byteOffset + stored.byteLength);
              },
            }) as unknown as File,
          };
        },
        removeEntry: async (name: string) => { files.delete(name); },
      };
      const originalStorage = Object.getOwnPropertyDescriptor(globalThis.navigator, 'storage');
      Object.defineProperty(globalThis.navigator, 'storage', {
        configurable: true,
        value: { getDirectory: async () => directory },
      });
      resetRegionTileSpillStoreForTests();
      return {
        files,
        restore: () => {
          resetRegionTileSpillStoreForTests();
          if (originalStorage) {
            Object.defineProperty(globalThis.navigator, 'storage', originalStorage);
          } else {
            delete (globalThis.navigator as { storage?: unknown }).storage;
          }
        },
      };
    }

    it.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)(
      'enables exactSpatialOps synchronously on small documents for %s',
      (action) => {
        const lower = createRasterLayer({ id: 'lower', name: 'Lower', width: 16, height: 8 });
        const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 16, height: 8 });
        const document = createDocument({
          name: 'Small exact',
          width: 16,
          height: 8,
          layers: [lower, upper],
          activeLayerId: upper.id,
        });
        useEditorStore.getState().setDocument(document);

        let exactActive = false;
        const exactSeen: boolean[] = [];
        const compositor = {
          invalidate: vi.fn(),
          withExactSpatialOps: vi.fn(<T,>(fn: () => T): T => {
            exactActive = true;
            try { return fn(); } finally { exactActive = false; }
          }),
          readCompositePixelsSrgb: vi.fn((target: EditorDocument) => {
            exactSeen.push(exactActive);
            return { width: target.width, height: target.height, data: new Uint8Array(target.width * target.height * 4).fill(77) };
          }),
          readCompositePixelsSrgbAsync: vi.fn(),
          uploadPixelsToLayer: vi.fn(),
        } as unknown as Compositor;
        const deferHeavyWork = vi.fn(async (_label: string, work: () => void | Promise<void>) => { await work(); });

        const { result } = renderHook(() => useLayerMergeActions(ports({
          compositorRef: { current: compositor },
          commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
          deferHeavyWork,
        })));

        result.current[action]();

        expect(deferHeavyWork).not.toHaveBeenCalled();
        expect(compositor.readCompositePixelsSrgbAsync).not.toHaveBeenCalled();
        expect(exactSeen).toEqual([true]);
        expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      },
    );

    it.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)(
      'runs %s asynchronously through deferHeavyWork with exactSpatialOps on >4 MP documents',
      async (action) => {
        // 2500 x 2000 = 5,000,000 px (> 4,000,000 threshold).
        const width = 2500;
        const height = 2000;
        const lower = createRasterLayer({ id: 'lower', name: 'Lower', width, height });
        const upper = createRasterLayer({ id: 'upper', name: 'Upper', width, height });
        const document = createDocument({
          name: 'Big exact',
          width,
          height,
          layers: [lower, upper],
          activeLayerId: upper.id,
        });
        useEditorStore.getState().setDocument(document);

        const payload = new Uint8Array([11, 22, 33, 255]);
        const asyncCalls: Array<{ exactSpatialOps?: boolean; aborted: boolean }> = [];
        const compositor = {
          invalidate: vi.fn(),
          isContextLost: () => false,
          readCompositePixelsSrgb: vi.fn(),
          readCompositePixelsSrgbAsync: vi.fn(async (
            _target: EditorDocument,
            signal?: AbortSignal,
            options?: { readonly exactSpatialOps?: boolean },
          ) => {
            asyncCalls.push({ exactSpatialOps: options?.exactSpatialOps, aborted: signal?.aborted ?? false });
            return { width, height, data: payload };
          }),
          uploadPixelsToLayer: vi.fn(),
        } as unknown as Compositor;
        const deferHeavyWork = vi.fn(async (_label: string, work: () => void | Promise<void>) => { await work(); });

        const { result } = renderHook(() => useLayerMergeActions(ports({
          compositorRef: { current: compositor },
          commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
          deferHeavyWork,
        })));

        result.current[action]();

        await waitFor(() => expect(useEditorStore.getState().history.undoStack).toHaveLength(1));
        expect(deferHeavyWork).toHaveBeenCalledOnce();
        expect(compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
        expect(asyncCalls).toEqual([{ exactSpatialOps: true, aborted: false }]);
        expect(compositor.uploadPixelsToLayer).toHaveBeenCalledOnce();
      },
    );

    it.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)(
      'aborts large-document %s cleanly without mutating the document when the document changes mid-readback',
      async (action) => {
        const width = 2500;
        const height = 2000;
        const lower = createRasterLayer({ id: 'lower', name: 'Lower', width, height });
        const upper = createRasterLayer({ id: 'upper', name: 'Upper', width, height });
        const document = createDocument({
          name: 'Stale big',
          width,
          height,
          layers: [lower, upper],
          activeLayerId: upper.id,
        });
        useEditorStore.getState().setDocument(document);

        let resolveRead: ((value: { width: number; height: number; data: Uint8Array } | null) => void) | null = null;
        let sawAbort = false;
        const compositor = {
          invalidate: vi.fn(),
          isContextLost: () => false,
          readCompositePixelsSrgbAsync: vi.fn((_target: EditorDocument, signal?: AbortSignal) => new Promise<{ width: number; height: number; data: Uint8Array } | null>((resolve) => {
            signal?.addEventListener('abort', () => { sawAbort = true; }, { once: true });
            resolveRead = resolve;
          })),
          uploadPixelsToLayer: vi.fn(),
        } as unknown as Compositor;
        let workPromise: Promise<void> | null = null;
        const deferHeavyWork = vi.fn((_label: string, work: () => void | Promise<void>) => {
          workPromise = Promise.resolve(work());
          return workPromise;
        });

        const { result } = renderHook(() => useLayerMergeActions(ports({
          compositorRef: { current: compositor },
          commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
          deferHeavyWork,
        })));

        result.current[action]();
        await waitFor(() => expect(resolveRead).not.toBeNull());

        // Mutate document while async readback is in flight.
        const replacement = createBlankDocument(16, 8, 'Replacement');
        useEditorStore.getState().setDocument(replacement);
        expect(sawAbort).toBe(true);

        // Even if the readback resolves late with pixels, nothing uploads or commits.
        resolveRead!({ width, height, data: new Uint8Array([1, 2, 3, 255]) });
        await workPromise;

        expect(compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
        expect(useEditorStore.getState().document).toBe(replacement);
        expect(useEditorStore.getState().history.undoStack).toEqual([]);
      },
    );

    it('attaches a spillable CommandSpillController + disposeRetainedSnapshots that spills, hydrates on Redo, and releases on eviction', async () => {
      const opfs = installMemoryOpfs();
      try {
        const lower = createRasterLayer({ id: 'lower', name: 'Lower', width: 16, height: 8 });
        const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 16, height: 8 });
        const document = createDocument({
          name: 'Spillable',
          width: 16,
          height: 8,
          layers: [lower, upper],
          activeLayerId: upper.id,
        });
        useEditorStore.getState().setDocument(document);

        const mergedBytes = new Uint8Array(16 * 8 * 4);
        for (let i = 0; i < mergedBytes.length; i += 1) mergedBytes[i] = (i * 13) & 255;

        const uploaded: Array<{ layerId: string; data: Uint8Array }> = [];
        const compositor = {
          invalidate: vi.fn(),
          withExactSpatialOps: <T,>(fn: () => T) => fn(),
          readCompositePixelsSrgb: vi.fn(() => ({ width: 16, height: 8, data: mergedBytes })),
          uploadPixelsToLayer: vi.fn((layerId: string, _w: number, _h: number, data: Uint8Array) => {
            uploaded.push({ layerId, data: data.slice() });
          }),
        } as unknown as Compositor;

        const { result } = renderHook(() => useLayerMergeActions(ports({
          compositorRef: { current: compositor },
          commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
        })));

        result.current.flattenImage();

        const command = useEditorStore.getState().history.undoStack.at(-1);
        expect(command?.spill).toBeDefined();
        expect(command?.dispose).toBeDefined();
        const spill = command!.spill!;

        expect(spill.canSpill()).toBe(true);
        expect(spill.residentMemoryBytes()).toBe(mergedBytes.byteLength);
        expect(spill.needsHydration()).toBe(false);

        // Spill to OPFS: resident RAM drops to 0 and OPFS holds the persisted record.
        expect(await spill.beginSpill()).toBe(true);
        expect(spill.residentMemoryBytes()).toBe(0);
        expect(spill.needsHydration()).toBe(true);
        expect(opfs.files.size).toBe(1);

        // Undo while spilled, then Redo: editorStore hydrates the spilled payload and uploads exact bytes.
        useEditorStore.getState().undo();
        await waitFor(() => expect(useEditorStore.getState().history.redoStack).toHaveLength(1));

        // Re-spill to ensure Redo explicitly hydrates from OPFS.
        expect(await spill.beginSpill()).toBe(true);
        expect(spill.residentMemoryBytes()).toBe(0);
        expect(spill.needsHydration()).toBe(true);

        uploaded.length = 0;
        useEditorStore.getState().redo();
        await waitFor(() => expect(useEditorStore.getState().history.undoStack).toHaveLength(1));
        expect(uploaded).toHaveLength(1);
        expect(uploaded[0]!.data).toEqual(mergedBytes);

        // Clearing history evicts the command, releases resident bytes, and deletes the OPFS spill record.
        useEditorStore.getState().clearHistory();
        expect(spill.residentMemoryBytes()).toBe(0);
        expect(spill.canSpill()).toBe(false);
        await waitFor(() => expect(opfs.files.size).toBe(0));
      } finally {
        opfs.restore();
      }
    });

    it('surfaces an error toast when async >4 MP readback returns null on a still-current document', async () => {
      const width = 2500;
      const height = 2000;
      const lower = createRasterLayer({ id: 'lower', name: 'Lower', width, height });
      const upper = createRasterLayer({ id: 'upper', name: 'Upper', width, height });
      const document = createDocument({
        name: 'Null readback',
        width,
        height,
        layers: [lower, upper],
        activeLayerId: upper.id,
      });
      useEditorStore.getState().setDocument(document);

      const showToast = vi.fn();
      let workPromise: Promise<void> | null = null;
      const compositor = {
        invalidate: vi.fn(),
        isContextLost: () => false,
        readCompositePixelsSrgbAsync: vi.fn(async () => null),
        uploadPixelsToLayer: vi.fn(),
      } as unknown as Compositor;
      const deferHeavyWork = vi.fn((_label: string, work: () => void | Promise<void>) => {
        workPromise = Promise.resolve(work());
        return workPromise;
      });

      const { result } = renderHook(() => useLayerMergeActions(ports({
        compositorRef: { current: compositor },
        commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
        deferHeavyWork,
        showToast,
      })));

      result.current.flattenImage();
      await waitFor(() => expect(workPromise).not.toBeNull());
      await workPromise;

      expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');
      expect(compositor.uploadPixelsToLayer).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(document);
    });

    it('ignores a stale hydrate resolution when beginSpill re-spills an already-persisted merge payload', async () => {
      let releaseRead: (() => void) | null = null;
      const files = new Map<string, Uint8Array>();
      const directory = {
        getDirectoryHandle: async () => directory,
        getFileHandle: async (name: string, options?: { create?: boolean }) => {
          if (!options?.create && !files.has(name)) throw new Error(`Missing OPFS file ${name}`);
          let pending = new Uint8Array(0);
          return {
            createWritable: async () => ({
              write: async (data: Uint8Array) => { pending = data.slice(); },
              close: async () => { files.set(name, pending); },
              abort: async () => {},
            }),
            getFile: async () => ({
              arrayBuffer: async () => {
                await new Promise<void>((resolve) => { releaseRead = resolve; });
                const stored = files.get(name)!;
                return stored.buffer.slice(stored.byteOffset, stored.byteOffset + stored.byteLength);
              },
            }) as unknown as File,
          };
        },
        removeEntry: async (name: string) => { files.delete(name); },
      };
      const originalStorage = Object.getOwnPropertyDescriptor(globalThis.navigator, 'storage');
      Object.defineProperty(globalThis.navigator, 'storage', {
        configurable: true,
        value: { getDirectory: async () => directory },
      });
      resetRegionTileSpillStoreForTests();
      try {
        const lower = createRasterLayer({ id: 'lower', name: 'Lower', width: 16, height: 8 });
        const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 16, height: 8 });
        const document = createDocument({
          name: 'Spill race',
          width: 16,
          height: 8,
          layers: [lower, upper],
          activeLayerId: upper.id,
        });
        useEditorStore.getState().setDocument(document);

        const compositor = {
          invalidate: vi.fn(),
          withExactSpatialOps: <T,>(fn: () => T) => fn(),
          readCompositePixelsSrgb: vi.fn(() => ({ width: 16, height: 8, data: new Uint8Array(16 * 8 * 4).fill(9) })),
          uploadPixelsToLayer: vi.fn(),
        } as unknown as Compositor;

        const { result } = renderHook(() => useLayerMergeActions(ports({
          compositorRef: { current: compositor },
          commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
        })));

        result.current.flattenImage();
        const spill = useEditorStore.getState().history.undoStack.at(-1)!.spill!;
        expect(await spill.beginSpill()).toBe(true);

        const hydratePromise = spill.hydrate();
        await waitFor(() => expect(releaseRead).not.toBeNull());
        // Re-spill while hydrate() is still reading from OPFS.
        expect(await spill.beginSpill()).toBe(true);
        releaseRead!();
        await hydratePromise;

        expect(spill.residentMemoryBytes()).toBe(0);
        expect(spill.needsHydration()).toBe(true);
        useEditorStore.getState().clearHistory();
        await waitFor(() => expect(files.size).toBe(0));
      } finally {
        resetRegionTileSpillStoreForTests();
        if (originalStorage) {
          Object.defineProperty(globalThis.navigator, 'storage', originalStorage);
        } else {
          delete (globalThis.navigator as { storage?: unknown }).storage;
        }
      }
    });
  });
});
