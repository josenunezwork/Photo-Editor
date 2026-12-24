// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { noteCanvasDraft, registerCanvasDraftUndo } from '@/lib/shell/canvasDraftUndo';
import { createHistoryBookmark, persistHistoryBookmarks } from '@/lib/history/historyBookmarks';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

import { HistoryPanel } from './HistoryPanel';

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useCanvasDraftHistoryStore.setState({ draft: null });
  useEditorStore.getState().setDocument(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Register({ actions }: { readonly actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

function seed(): HTMLElement {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Feel'));
  for (const name of ['Paint 0', 'Paint 1', 'Paint 2']) {
    useEditorStore.getState().commitCompletedResourceCommand(name, () => undefined, () => undefined);
  }
  act(() => useEditorStore.getState().undo());
  return render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>).container;
}

describe('The panel while something is unfinished on the canvas', () => {
  const labels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);
  const actionButton = (name: string) => screen.getByRole('button', { name });

  it('steps the open draft with Undo and Redo, and leaves the document history alone', () => {
    seed();
    const step = vi.fn();
    act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Pen anchor', canUndo: true, canRedo: true, step } }));
    const before = useEditorStore.getState().history;
    // False: the press was taken, so focus stays where the draft is.
    expect(fireEvent.mouseDown(actionButton('Undo Pen anchor'))).toBe(false);
    fireEvent.click(actionButton('Undo Pen anchor'));
    fireEvent.click(actionButton('Redo Pen anchor'));
    expect(step.mock.calls).toEqual([['undo'], ['redo']]);
    expect(useEditorStore.getState().history).toBe(before);

    act(() => useCanvasDraftHistoryStore.setState({ draft: null }));
    expect(fireEvent.mouseDown(actionButton('Undo Paint 1'))).toBe(true);
    fireEvent.click(actionButton('Undo Paint 1'));
    expect(labels()).toEqual(['Paint 0']);
  });

  it('takes an edit made after the newest path point first, then the point', () => {
    let points = [{}, {}];
    const read = () => (points.length ? { kind: 'pen', label: 'Pen anchor', points } : null);
    const release = registerCanvasDraftUndo({ read, stepBack: () => { points = points.slice(0, -1); } });
    try {
      noteCanvasDraft(read());
      seed();
      fireEvent.click(actionButton('Undo Paint 1'));
      fireEvent.click(actionButton('Undo Paint 0'));
      expect([labels(), points.length]).toEqual([[], 2]);
      fireEvent.click(actionButton('Undo Pen anchor'));
      expect(points).toHaveLength(1);
    } finally {
      act(() => { release(); noteCanvasDraft(null); });
    }
  });

  it('refuses Undo at the start of a text edit instead of undoing the photo under it', () => {
    seed();
    const step = vi.fn();
    act(() => useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step } }));
    fireEvent.click(actionButton('Finish or cancel this text to undo earlier steps'));
    fireEvent.click(actionButton('Nothing to redo'));
    expect(step).not.toHaveBeenCalled();
    expect(labels()).toEqual(['Paint 0', 'Paint 1']);
  });

  it('keeps a row or bookmark click from replacing the document an open text edit must commit to', () => {
    useEditorStore.setState((state) => ({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...state.collapsedPanels, history: false } }));
    seed();
    cleanup();
    const documentId = useEditorStore.getState().document!.id;
    const { bookmark, bookmarks } = createHistoryBookmark([], useEditorStore.getState().history, 'Sky tone');
    persistHistoryBookmarks(documentId, bookmarks);
    act(() => useEditorStore.getState().redo());
    let editing = true;
    const showToast = vi.fn();
    const actions = {
      hasInlineTextDraft: () => editing, previewHistorySnapshot: vi.fn(), requestHistoryThumbnail: vi.fn(), showToast,
    } as unknown as CanvasActions;
    const { container } = render(<CanvasActionsProvider><Register actions={actions} /><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const first = () => container.querySelector<HTMLElement>('[data-history-index="0"]')!;
    const document = useEditorStore.getState().document;
    fireEvent.click(first());
    fireEvent.click(container.querySelector(`[data-history-snapshot-id="${bookmark!.id}"]`)!);
    expect(useEditorStore.getState().document).toBe(document);
    expect(labels()).toEqual(['Paint 0', 'Paint 1', 'Paint 2']);
    expect(screen.getAllByText(textPlacementCopy.finishCanvasDraft).length).toBeGreaterThan(0);
    expect(showToast.mock.calls[0]?.[0]).toBe(textPlacementCopy.finishCanvasDraft);

    editing = false;
    fireEvent.click(container.querySelector(`[data-history-snapshot-id="${bookmark!.id}"]`)!);
    expect(labels()).toEqual(['Paint 0', 'Paint 1']);
    fireEvent.click(first());
    expect(labels()).toEqual(['Paint 0']);
  });

  it('drags along the timeline by Undo and Redo alone, and Escape goes back to where the drag began', () => {
    useEditorStore.setState((state) => ({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro', collapsedPanels: { ...state.collapsedPanels, history: false } }));
    const container = seed();
    const commands = () => { const { undoStack, redoStack } = useEditorStore.getState().history; return [...undoStack, ...[...redoStack].reverse()]; };
    const before = commands();
    const rows = [...container.querySelectorAll<HTMLElement>('[data-history-index]')];
    rows.forEach((row, position) => vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, position * 36, 200, 36)));
    const pointer = (type: string, target: EventTarget, y: number) => act(() => {
      target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientY: y }), { pointerId: 1, pointerType: 'mouse' }));
    });
    const timeline = container.querySelector<HTMLElement>('[data-history-index]')!.closest<HTMLElement>('[role="listbox"]')!;
    Object.assign(timeline, { setPointerCapture: () => undefined, hasPointerCapture: () => false });

    pointer('pointerdown', rows[2]!, 90);
    pointer('pointermove', document, 10);
    pointer('pointerup', document, 50);
    expect(labels()).toEqual(['Paint 0']);
    expect(commands()).toEqual(before);

    pointer('pointerdown', rows[1]!, 50);
    pointer('pointermove', document, 130);
    expect(labels()).toEqual(['Paint 0', 'Paint 1', 'Paint 2']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(labels()).toEqual(['Paint 0']);
    expect(commands()).toEqual(before);
  });
});
