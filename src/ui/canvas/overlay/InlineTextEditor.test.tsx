// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';

import { InlineTextEditor } from './InlineTextEditor';

afterEach(cleanup);

function pointer(editor: HTMLElement, type: 'pointercancel' | 'pointerdown' | 'pointermove' | 'pointerup', x: number, pointerId = 7, isPrimary = true) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 5 });
  Object.defineProperties(event, {
    isPrimary: { value: isPrimary },
    pointerId: { value: pointerId },
  });
  fireEvent(editor, event);
}

describe('InlineTextEditor deferred mount', () => {
  it('measures text without assigning percentage canvas font stretch', () => {
    const assignments = vi.fn();
    const context = { font: '', set fontStretch(value: string) { assignments(value); },
      measureText: (value: string) => ({ width: value.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18,
          fontStretch: 82, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value="Hello" zoom={1} />);
      expect(assignments).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'Edit text' })).toBeTruthy();
    } finally { getContext.mockRestore(); }
  });

  it('drags across shaped caret stops through the host source-point mapping', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const pointerToSource = vi.fn(({ x, y }: { x: number; y: number }) => ({ x: x - 100, y }));
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        pointerToSource={pointerToSource}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const editor = screen.getByRole('textbox', { name: 'Edit text' }).closest('[data-inline-text-editor="true"]') as HTMLElement;
    const input = inputRef.current!;
    let captured: number | null = null;
    Object.defineProperties(editor, {
      hasPointerCapture: { configurable: true, value: (id: number) => captured === id },
      releasePointerCapture: { configurable: true, value: () => { captured = null; } },
      setPointerCapture: { configurable: true, value: (id: number) => { captured = id; } },
    });

    pointer(editor, 'pointerdown', 100);
    pointer(editor, 'pointermove', 132);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(3);
    pointer(editor, 'pointermove', 154, 8, false);
    expect(input.selectionEnd).toBe(3);
    pointer(editor, 'pointerup', 132);
    expect(captured).toBeNull();
    expect(pointerToSource).toHaveBeenCalledWith({ x: 132, y: 5 });
    getContext.mockRestore();
  });

  it('does not replace an IME selection with a pointer selection during composition', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const input = inputRef.current!;
    const editor = input.closest('[data-inline-text-editor="true"]') as HTMLElement;
    const capture = vi.fn();
    Object.defineProperty(editor, 'setPointerCapture', { configurable: true, value: capture });
    fireEvent.compositionStart(input);
    pointer(editor, 'pointerdown', 0);

    expect(capture).not.toHaveBeenCalled();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    getContext.mockRestore();
  });

  it('focuses its textarea as it mounts so the first typed character is not lost', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Edit text' }) as HTMLTextAreaElement;
    expect(inputRef.current).toBe(input);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Hello'.length);
    focus.mockRestore();
    getContext.mockRestore();
  });

  it('keeps the mount focus one-shot when the edited value changes', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const text = { align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 } as const;
    const { rerender } = render(
      <InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef} onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} text={text} value="Hello" zoom={1} />,
    );
    expect(focus).toHaveBeenCalledTimes(1);

    // Typing re-renders with a new value. The focus-and-select effect is keyed
    // on the textarea ref alone: refocusing here would move a caret the typist
    // placed, so a selection-reading callback that changed identity per render
    // would be a defect.
    rerender(
      <InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef} onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} text={text} value="Hello!" zoom={1} />,
    );

    expect(focus).toHaveBeenCalledTimes(1);
    focus.mockRestore();
    getContext.mockRestore();
  });
});
