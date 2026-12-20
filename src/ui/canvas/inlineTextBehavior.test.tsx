// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextDraftSession } from '@/lib/text/textDraft';
import { createTextContent, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from './hooks/interactionTypes';
import { commitInlineTextPlacement, useInlineTextBox } from './hooks/useInlineTextBox';
import { inlineTextDraftBounds } from './inlineTextDraftBounds';
import { InlineTextEditor } from './overlay/InlineTextEditor';
import { InlineTextInput } from './overlay/InlineTextInput';
import { inlineTextBoxCopy } from './textEditCopy';

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().newDocument(400, 300, 'transparent');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function installRealEmptyInkCanvasStub() {
  const ctx = {
    font: '',
    fillStyle: '#ffffff',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'top' as CanvasTextBaseline,
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    rect: () => {},
    clip: () => {},
    clearRect: () => {},
    fillRect: () => {},
    fillText: () => {},
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    putImageData: () => {},
    measureText: (value: string) => ({
      width: value.length * 10,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: value.length * 10,
      actualBoundingBoxAscent: value.length > 0 ? 12 : 0,
      actualBoundingBoxDescent: value.length > 0 ? 4 : 0,
    }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
}

describe('inline text edit defects', () => {
  // Defect: src/ui/canvas/inlineTextDraftBounds.ts:6-16 (inlineTextDraftBounds)
  // Real measureTextInkBounds returns { left: 0, top: 0, right: 0, bottom: 0 } (not null) when
  // point text content is cleared to ''. inlineTextDraftBounds treats that non-null zero box as
  // real ink bounds and returns { x: 0, y: 0, w: 0, h: 0 } instead of fallback, teleporting the
  // floating Commit/Cancel bar to (0, 0).
  it.fails('inlineTextDraftBounds preserves fallback position when point text content is cleared to empty', () => {
    installRealEmptyInkCanvasStub();
    const emptyPointText: TextContent = {
      ...createTextContent(600, 400),
      content: '',
      x: 240,
      y: 180,
    };
    const fallback = { x: 240, y: 180, w: 160, h: 48 };

    expect(inlineTextDraftBounds(emptyPointText, fallback)).toEqual(fallback);
  });

  // Defect: src/ui/canvas/overlay/InlineTextEditor.tsx:317, 345 (corner resize pointercancel)
  // When a text box has explicit boxWidth but auto height (boxHeight: undefined), cancelling a
  // corner-handle drag writes { boxWidth: initial.width, boxHeight: initial.height } with the
  // computed numeric height instead of restoring boxHeight: undefined.
  it.fails('cancelling a corner-handle drag on an auto-height text box restores boxHeight to undefined', () => {
    installRealEmptyInkCanvasStub();
    const onLayoutChange = vi.fn();
    const autoHeightText: TextContent = {
      ...createTextContent(400, 300),
      content: 'Wrapped headline',
      boxWidth: 180,
      boxHeight: undefined,
      x: 20,
      y: 20,
    };

    render(
      <InlineTextInput
        ariaLabel="Edit text"
        inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()}
        onCommit={vi.fn()}
        onInputMutation={() => ({ ok: true })}
        origin={{ x: 0, y: 0 }}
        value={autoHeightText.content}
      >
        <InlineTextEditor
          fallbackHeight={40}
          onLayoutChange={onLayoutChange}
          text={autoHeightText}
          value={autoHeightText.content}
          zoom={1}
        />
      </InlineTextInput>,
    );

    const cornerHandle = screen.getByRole('button', { name: inlineTextBoxCopy.resize });
    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 60 });
    Object.defineProperty(down, 'pointerId', { value: 5 });
    fireEvent(cornerHandle, down);

    const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 240, clientY: 120 });
    Object.defineProperty(move, 'pointerId', { value: 5 });
    fireEvent(cornerHandle, move);

    const cancel = new MouseEvent('pointercancel', { bubbles: true });
    Object.defineProperty(cancel, 'pointerId', { value: 5 });
    fireEvent(cornerHandle, cancel);

    expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 180, boxHeight: undefined });
  });
});

describe('inline text placement and resize cancel behaviours', () => {
  function harness() {
    const editRef = { current: null as InlineTextEditState | null };
    const sessionRef = { current: null as TextDraftSession | null };
    const { result } = renderHook(() => useInlineTextBox({ editRef, sessionRef, setEdit: (edit) => { editRef.current = edit; } }));
    return { result, editRef, sessionRef };
  }

  it('leaves zero History when an inline placement is cancelled or committed empty, and succeeds cleanly on a second placement', () => {
    const context = harness();
    const before = useEditorStore.getState();

    // First placement: start, edit layout, try committing whitespace-only -> 'unchanged', then abandon (cancel).
    context.result.current.beginPlacement({ x: 30, y: 40, w: 150, h: 60 }, true);
    context.result.current.changeLayout({ fontSize: 36 });
    expect(commitInlineTextPlacement(context.editRef.current!, { ...context.sessionRef.current!.current.currentText, content: '   \n  ' })).toBe('unchanged');
    context.editRef.current = null;
    context.sessionRef.current = null;

    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);

    // Second placement commits in one History entry and Undo returns to the exact initial document.
    context.result.current.beginPlacement({ x: 50, y: 60, w: 180, h: 70 }, true);
    expect(commitInlineTextPlacement(context.editRef.current!, { ...context.sessionRef.current!.current.currentText, content: 'Second try' })).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.text)?.text?.content).toBe('Second try');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before.document);
  });

  it('restores the initial boxWidth when a width-handle pointer drag is cancelled', () => {
    installRealEmptyInkCanvasStub();
    const onLayoutChange = vi.fn();
    const bounded: TextContent = {
      ...createTextContent(400, 300),
      content: 'Headline',
      boxWidth: 160,
      boxHeight: 80,
      x: 10,
      y: 10,
    };

    render(
      <InlineTextInput
        ariaLabel="Edit text"
        inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()}
        onCommit={vi.fn()}
        onInputMutation={() => ({ ok: true })}
        origin={{ x: 0, y: 0 }}
        value={bounded.content}
      >
        <InlineTextEditor
          fallbackHeight={40}
          onLayoutChange={onLayoutChange}
          text={bounded}
          value={bounded.content}
          zoom={1}
        />
      </InlineTextInput>,
    );

    const widthHandle = screen.getByRole('button', { name: inlineTextBoxCopy.width });
    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 170, clientY: 50 });
    Object.defineProperty(down, 'pointerId', { value: 3 });
    fireEvent(widthHandle, down);

    const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 250, clientY: 50 });
    Object.defineProperty(move, 'pointerId', { value: 3 });
    fireEvent(widthHandle, move);

    const cancel = new MouseEvent('pointercancel', { bubbles: true });
    Object.defineProperty(cancel, 'pointerId', { value: 3 });
    fireEvent(widthHandle, cancel);

    expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 160 });
  });
});
