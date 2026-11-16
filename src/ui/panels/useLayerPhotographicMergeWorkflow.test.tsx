// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useLayerPhotographicMergeWorkflow } from './useLayerPhotographicMergeWorkflow';

vi.mock('@/ui/panels/layer-photographic-merge-lazy/LayerPhotographicMergeWorkspace', () => ({
  LayerPhotographicMergeWorkspace: () => null,
  buildLayerPhotographicMergeReview: () => ({}),
}));
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); useEditorStore.getState().setDocument(null); });

it('keeps an open photographic review through a thumbnail refresh and retires on port replacement', async () => {
  const source = createBlankDocument(40, 30, 'Merge');
  useEditorStore.getState().setDocument(source);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, effectDraft: null, opacityDraft: null,
    compareEffectsEnabled: false, compareEffectsPeek: false, effectSoloTarget: null, quickMaskActive: false });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const panel = document.createElement('div');
  const opener = document.createElement('button');
  panel.append(opener); document.body.append(panel);
  vi.spyOn(panel, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 40, 30)] as unknown as DOMRectList);
  const release = vi.fn();
  const capture = vi.fn(() => ({ isCurrent: () => true, release }));
  const run = vi.fn();
  const actions = { captureLayerPhotographicMerge: capture, runReviewedMultiLayerMerge: run } as unknown as CanvasActions;
  const { result, rerender } = renderHook(({ actions }) => useLayerPhotographicMergeWorkflow({ current: panel }, 'all', actions, new Set(source.layers.map(layer => layer.id))), { initialProps: { actions } });
  Object.assign(result.current.launcherRef, { current: opener });
  act(() => result.current.open());
  await waitFor(() => expect(result.current.presentation?.phase).toBe('ready'));
  rerender({ actions: { ...actions, documentTabs: [] } });
  expect(result.current.presentation?.phase).toBe('ready');
  expect(release).not.toHaveBeenCalled();
  rerender({ actions: { ...actions, captureLayerPhotographicMerge: vi.fn() } });
  expect(result.current.presentation?.phase).toBe('retired');
  expect(release).toHaveBeenCalledOnce();
});
