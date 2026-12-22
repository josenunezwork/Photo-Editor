// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextDraftSession } from '@/lib/text/textDraft';
import { createTextContent, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from './hooks/interactionTypes';
import { commitInlineTextPlacement, useInlineTextBox } from './hooks/useInlineTextBox';
import { inlineTextDraftBounds } from './inlineTextDraftBounds';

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
  it('inlineTextDraftBounds preserves fallback position when point text content is cleared to empty', () => {
    installRealEmptyInkCanvasStub();
    const emptyPointText: TextContent = {
      ...createTextContent(600, 400),
      content: '',
      x: 240,
      y: 180,
    };
    const fallback = { x: 240, y: 180, w: 160, h: 48 };

    expect(inlineTextDraftBounds(emptyPointText, fallback)).toEqual(fallback);
    // Bounded empty text still preserves its explicit box geometry instead of falling back to point fallback.
    expect(inlineTextDraftBounds({ ...emptyPointText, boxWidth: 300, boxHeight: 120 }, fallback))
      .toEqual({ x: 240, y: 180, w: 300, h: 120 });
    // A draft moved after it opened takes its strip along even while it is empty.
    expect(inlineTextDraftBounds({ ...emptyPointText, x: 270, y: 150 }, fallback, emptyPointText)).toEqual({ x: 270, y: 150, w: 160, h: 48 });
  });
});

describe('inline text placement behaviours', () => {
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

  // Text layers are canvas-sized, so Commit keeps only what lies on the canvas. The draft box
  // starts inside the canvas so it wraps and shows exactly what Commit keeps.
  it.each([
    { name: 'past the right and bottom edges', rect: { x: 320, y: 240, w: 200, h: 120 }, geometry: { x: 320, y: 240, boxWidth: 80, boxHeight: 60 } },
    { name: 'starting on the pasteboard', rect: { x: -30, y: -10, w: 120, h: 80 }, geometry: { x: 0, y: 0, boxWidth: 90, boxHeight: 70 } },
    { name: 'wholly inside the canvas', rect: { x: 30.4, y: 40.4, w: 150.4, h: 60.4 }, geometry: { x: 30, y: 40, boxWidth: 150, boxHeight: 60 } },
  ])('places a box dragged $name at the geometry Commit keeps', ({ rect, geometry }) => {
    const context = harness();
    context.result.current.beginPlacement(rect, true);
    expect(context.editRef.current!.currentText).toMatchObject(geometry);
    expect(context.editRef.current!.bounds).toEqual({ x: geometry.x, y: geometry.y, w: geometry.boxWidth, h: geometry.boxHeight });
    expect(commitInlineTextPlacement(context.editRef.current!, { ...context.sessionRef.current!.current.currentText, content: 'Edge caption' })).toBe('committed');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.text)?.text).toMatchObject(geometry);
  });

  it('places point text clicked on the pasteboard at the canvas edge Commit uses, still auto-growing', () => {
    const context = harness();
    context.result.current.beginPlacement({ x: 450, y: -20, w: 0, h: 0 }, false);
    expect(context.editRef.current!.currentText).toMatchObject({ x: 399, y: 0 });
    expect(context.editRef.current!.currentText.boxWidth).toBeUndefined();
    expect(commitInlineTextPlacement(context.editRef.current!, { ...context.sessionRef.current!.current.currentText, content: 'Tag' })).toBe('committed');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.text)?.text).toMatchObject({ x: 399, y: 0 });
  });
});
