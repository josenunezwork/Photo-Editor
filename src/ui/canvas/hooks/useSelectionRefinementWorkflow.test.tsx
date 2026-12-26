// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { bumpRevision, createBlankDocument } from '@/model/Document';
import { type Selection, createSelectionFromMask, featherSelection, growSelection, shrinkSelection, borderSelection } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { refinementMask, type RefinementKind } from '@/lib/selection/refinementMask';
import { edgeRefinementMask, edgeRefinementSeed } from '@/lib/selection/edgeRefinementMask';
import { useSelectionRefinementWorkflow } from './useSelectionRefinementWorkflow';

const initial = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
beforeEach(() => {
  const source = createSelectionFromMask(19, 13, Float32Array.from({ length: 19 * 13 }, (_, i) => {
    const x = i % 19, y = Math.floor(i / 19);
    return x > 3 && x < 15 && y > 2 && y < 10 ? (x % 3 === 0 ? 0.65 : 1) : 0;
  }));
  useEditorStore.setState({ ...initial, document: { ...createBlankDocument(19, 13, 'Refinement'), selection: source }, hubOpen: false,
    history: createHistoryState(), resourceBridge: null });
  const canvas = document.createElement('section');
  canvas.id = 'canvas-workspace'; canvas.tabIndex = -1;
  vi.spyOn(canvas, 'getClientRects').mockReturnValue([{ width: 800, height: 600 }] as unknown as DOMRectList);
  document.body.append(canvas);
});
afterEach(() => { cleanup(); document.body.replaceChildren(); useEditorStore.setState(initial, true); useDocumentTabsStore.setState(initialTabs, true); vi.restoreAllMocks(); });

function open() {
  const hook = renderHook(() => useSelectionRefinementWorkflow());
  act(() => hook.result.current.open('feather'));
  expect(hook.result.current.view?.ready).toBe(true);
  return hook;
}

describe('selection refinement publication', () => {
  it.each(['feather', 'grow', 'shrink', 'border', 'smooth', 'edge'] as RefinementKind[])('%s publishes exactly the previewed mask once and restores the source with Undo', (kind) => {
    const hook = open(), source = useEditorStore.getState().document!.selection!;
    const before = useEditorStore.getState().document;
    const token = hook.result.current.view!.token;
    act(() => hook.result.current.change(token, kind, 2));
    const view = hook.result.current.view!;
    const preview = kind === 'edge' ? edgeRefinementMask(source, Uint8Array.from(source.data, (a) => Math.round(a * 255))) : refinementMask(source, kind, 2);
    act(() => hook.result.current.preview(token, view.decision, preview));
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    act(() => hook.result.current.apply(token, view.decision));
    expect(useEditorStore.getState().document?.selection).toBe(preview);
    expect(useEditorStore.getState().document?.selection?.data).toEqual(preview.data);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const applied = hook.result.current.view!;
    expect(applied.source).toBe(preview);
    expect(applied.preview).toBe(preview);
    expect(applied.previewBusy).toBe(false);
    act(() => hook.result.current.apply(token, applied.decision));
    expect(hook.result.current.view).toBe(applied);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.selection).toBe(source);
  });
  it('stages a second Grow only after a new adjustment decision', () => {
    const hook = open(), source = useEditorStore.getState().document!.selection!;
    const token = hook.result.current.view!.token;
    act(() => hook.result.current.change(token, 'grow', 1));
    const first = hook.result.current.view!;
    const grown = growSelection(source, 1);
    act(() => hook.result.current.preview(token, first.decision, grown));
    act(() => hook.result.current.apply(token, first.decision));
    const applied = hook.result.current.view!;
    const grownAgain = growSelection(grown, 1);
    expect(grownAgain.bounds).not.toEqual(grown.bounds);
    act(() => hook.result.current.preview(token, first.decision, grownAgain));
    expect(hook.result.current.view!.preview).toBe(grown);
    act(() => hook.result.current.preview(token, applied.decision, grownAgain));
    expect(hook.result.current.view!.preview).toBe(grown);

    act(() => hook.result.current.change(token, 'grow'));
    const second = hook.result.current.view!;
    expect(second.decision).not.toBe(applied.decision);
    expect(second.source).toBe(grown);
    expect(second.preview).toBeNull();
    act(() => hook.result.current.preview(token, second.decision, grownAgain));
    expect(useEditorStore.getState().document?.selection).toBe(grown);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    act(() => hook.result.current.apply(token, second.decision));
    act(() => hook.result.current.close(token));
    expect(hook.result.current.view).toBeNull();
    expect(useEditorStore.getState().document?.selection).toBe(grownAgain);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.selection).toBe(grown);
  });
  it.each([
    ['feather', featherSelection], ['grow', growSelection], ['shrink', shrinkSelection], ['border', (source: Selection, radius: number) => borderSelection(source, radius, true)],
  ] as const)('%s preview matches the existing native adjustment', (kind, native) => {
    const source = useEditorStore.getState().document!.selection!;
    expect(refinementMask(source, kind, 2).data).toEqual(native(source, 2).data);
  });
  it('uses a softened unknown band and a finer grid for image-aware edge refinement', async () => {
    const source = useEditorStore.getState().document!.selection!;
    const seed = edgeRefinementSeed(featherSelection(source, 8, true));
    const alpha = new Uint8Array(seed.length);
    const refineSubjectCutoutGpu = vi.fn(async () => alpha);
    const hook = renderHook(() => useSelectionRefinementWorkflow({ current: { refineSubjectCutoutGpu } as unknown as Compositor }));
    const controller = new AbortController();
    const result = await hook.result.current.refineEdge(source, 8, seed, controller.signal);
    expect(refineSubjectCutoutGpu).toHaveBeenCalledWith(useEditorStore.getState().document, seed,
      { width: 10, height: 7 }, controller.signal);
    expect(result).toBe(alpha);
    controller.abort();
    expect(await hook.result.current.refineEdge(source, 8, seed, controller.signal)).toBeNull();
    expect(refineSubjectCutoutGpu).toHaveBeenCalledTimes(1);
  });
  it('keeps the compact adjustment fallback reversible without a live display', async () => {
    const hook = open(), view = hook.result.current.view!;
    await act(async () => hook.result.current.applyCompact(view.token, view.decision));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.selection?.data).toEqual(featherSelection(view.source!, view.radii.feather, true).data);
    const first = hook.result.current.view!;
    await act(async () => hook.result.current.applyCompact(first.token, first.decision));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    expect(useEditorStore.getState().document?.selection?.data).toEqual(featherSelection(first.source!, view.radii.feather, true).data);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.selection).toBe(first.source);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.selection).toBe(view.source);
  });
  it('never publishes the screen-resolution draft before the exact mask is ready', () => {
    const hook = open(), view = hook.result.current.view!;
    const draft = createSelectionFromMask(2, 2, new Float32Array([0, 0.5, 0.75, 1]));
    act(() => hook.result.current.preview(view.token, view.decision, draft, true));
    expect(hook.result.current.view?.preview).toBe(draft);
    expect(hook.result.current.view?.previewBusy).toBe(true);
    act(() => hook.result.current.apply(view.token, view.decision));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document?.selection).toBe(view.source);
    const exact = refinementMask(view.source!, view.kind as 'feather', view.radii.feather);
    act(() => hook.result.current.preview(view.token, view.decision, exact));
    act(() => hook.result.current.apply(view.token, view.decision));
    expect(useEditorStore.getState().document?.selection).toBe(exact);
  });
  it('rejects a late preview from an older value and cannot apply while updating', () => {
    const hook = open(), view = hook.result.current.view!;
    const preview = refinementMask(view.source!, 'feather', 12);
    act(() => hook.result.current.change(view.token, 'grow', 3));
    act(() => hook.result.current.preview(view.token, view.decision, preview));
    expect(hook.result.current.view?.preview).toBeNull();
    act(() => hook.result.current.apply(view.token, hook.result.current.view!.decision));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('looks at the edge again after a stroke or its Undo, which change only the revision', () => {
    const hook = open(), { token } = hook.result.current.view!;
    act(() => hook.result.current.change(token, 'edge', 2));
    const view = hook.result.current.view!;
    act(() => hook.result.current.preview(token, view.decision, refinementMask(view.source!, 'feather', 2)));
    expect(hook.result.current.view?.previewBusy).toBe(false);
    act(() => useEditorStore.setState(({ document }) => ({ document: bumpRevision(document!) })));
    expect(hook.result.current.view).toMatchObject({ ready: true, preview: null, previewBusy: true });
  });
  it('retires a draft after a document change and closing a preview writes no History', () => {
    const hook = open(), view = hook.result.current.view!;
    act(() => hook.result.current.preview(view.token, view.decision, refinementMask(view.source!, 'feather', 2)));
    act(() => hook.result.current.close(view.token));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    act(() => hook.result.current.open('grow'));
    const next = hook.result.current.view!;
    act(() => useEditorStore.getState().selectNone());
    act(() => hook.result.current.preview(next.token, next.decision, refinementMask(view.source!, 'grow', 2)));
    expect(hook.result.current.view?.ready).toBe(false);
    expect(hook.result.current.view?.preview).toBeNull();
  });
  it('closes when switching tabs, replacing the document, or opening the Hub instead of leaking onto another photo', () => {
    const hook = open();
    expect(hook.result.current.view).not.toBeNull();
    act(() => useDocumentTabsStore.setState({ activeTabId: 'other-tab' }));
    expect(hook.result.current.view).toBeNull();

    act(() => useDocumentTabsStore.setState(initialTabs, true));
    act(() => hook.result.current.open('feather'));
    expect(hook.result.current.view).not.toBeNull();
    act(() => useEditorStore.setState((state) => ({ documentReplacementEpoch: state.documentReplacementEpoch + 1 })));
    expect(hook.result.current.view).toBeNull();

    act(() => hook.result.current.open('feather'));
    expect(hook.result.current.view).not.toBeNull();
    act(() => useEditorStore.setState({ hubOpen: true }));
    expect(hook.result.current.view).toBeNull();
  });
});
