// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextDraftSession } from '@/lib/text/textDraft';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from './hooks/interactionTypes';
import { commitInlineTextPlacement, useInlineTextBox } from './hooks/useInlineTextBox';
import { useInlineTextToolSwitch } from './hooks/useInlineTextToolSwitch';

const store = () => useEditorStore.getState();
const undoSteps = () => store().history.undoStack.length;

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  store().newDocument(400, 300, 'transparent');
});
afterEach(cleanup);

/** CanvasView's wiring: the real draft box, the real placement commit and the real tool state. */
function mountCanvas() {
  const editRef = { current: null as InlineTextEditState | null };
  const sessionRef = { current: null as TextDraftSession | null };
  const commit = vi.fn(() => {
    const status = commitInlineTextPlacement(editRef.current!, sessionRef.current!.current.currentText);
    if (status === 'committed' || status === 'unchanged') editRef.current = null;
  });
  const { result, rerender } = renderHook(() => {
    const activeTool = useEditorStore((state) => state.activeTool);
    useInlineTextToolSwitch(activeTool, editRef, commit);
    return useInlineTextBox({ editRef, sessionRef, setEdit: (edit) => { editRef.current = edit; } });
  });
  const open = (content: string) => {
    act(() => { result.current.beginPlacement({ x: 30, y: 40, w: 150, h: 60 }, true); });
    const session = sessionRef.current!;
    sessionRef.current = { ...session, current: { ...session.current, currentText: { ...session.current.currentText, content } } };
  };
  return { commit, editRef, open, rerender };
}

describe('choosing another tool with a text draft open', () => {
  it('keeps the typed text as one Undo step and closes the draft', () => {
    store().setActiveTool('text');
    const canvas = mountCanvas();
    canvas.open('Title');
    const before = undoSteps();

    act(() => store().setActiveTool('move'));

    expect(canvas.editRef.current).toBeNull();
    expect(store().document?.layers.find((layer) => layer.text)?.text?.content).toBe('Title');
    expect(undoSteps()).toBe(before + 1);
  });

  it('closes an empty draft without an Undo step', () => {
    store().setActiveTool('text');
    const canvas = mountCanvas();
    canvas.open('  ');
    const before = store().document;
    const steps = undoSteps();

    act(() => store().setActiveTool('crop'));

    expect(canvas.editRef.current).toBeNull();
    expect(store().document).toBe(before);
    expect(undoSteps()).toBe(steps);
  });

  it('leaves a draft opened under Move alone until the tool changes, and for a switch to Text', () => {
    store().setActiveTool('move');
    const canvas = mountCanvas();
    canvas.open('Title');
    canvas.rerender();
    act(() => store().setActiveTool('move'));
    // Text's options style the open draft, so picking it must not end the edit.
    act(() => store().setActiveTool('text'));
    expect(canvas.commit).not.toHaveBeenCalled();
    expect(canvas.editRef.current).not.toBeNull();

    act(() => store().setActiveTool('brush'));
    expect(canvas.commit).toHaveBeenCalledOnce();
  });

  it('does nothing without a draft', () => {
    const canvas = mountCanvas();
    act(() => store().setActiveTool('brush'));
    expect(canvas.commit).not.toHaveBeenCalled();
  });

  it('is wired to the canvas draft', () => {
    expect(readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8'))
      .toContain('useInlineTextToolSwitch(activeTool, inlineTextEditRef, commitInlineTextEdit);');
  });
});
