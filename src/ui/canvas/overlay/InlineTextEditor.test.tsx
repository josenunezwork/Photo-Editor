// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';

import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';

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
    const context = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), clearRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(0) }), translate: vi.fn(), fillText: vi.fn(), font: '', set fontStretch(value: string) { assignments(value); },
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

  it('previews mixed runs with the committed painter and alphabetic baselines', () => {
    const draws: Array<{ value: string; font: string; color: string; baseline: string }> = [];
    const context = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), clearRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(0) }),
      font: '', fillStyle: '', textBaseline: '', textAlign: '', translate: vi.fn(),
      measureText: (value: string) => ({ width: value.length * 8, fontBoundingBoxAscent: 15, fontBoundingBoxDescent: 4 }),
      fillText(value: string) { draws.push({ value, font: this.font, color: this.fillStyle, baseline: this.textBaseline }); },
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={50} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#ffffff', content: 'Bold red', fontFamily: 'Arial', fontSize: 18,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 12, y: 16,
          runs: [{ start: 0, end: 4, style: { fontWeight: 700 } }, { start: 5, end: 8, style: { color: '#ff304f', fontSize: 30 } }] }}
        value="Bold red" zoom={1} />);
      expect(draws).toEqual([
        { value: 'Bold', font: 'normal 700 18px Arial', color: '#ffffff', baseline: 'alphabetic' },
        { value: ' ', font: 'normal 400 18px Arial', color: '#ffffff', baseline: 'alphabetic' },
        { value: 'red', font: 'normal 400 30px Arial', color: '#ff304f', baseline: 'alphabetic' },
      ]);
      expect(document.querySelector('[data-inline-text-pixels]')).toBeTruthy();
    } finally { getContext.mockRestore(); }
  });

  it('marks clipped text as overflowing, fits at the requested size and resizes by keyboard', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const change = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" controlsHost={{ current: host }} fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} onLayoutChange={change}
        text={{ align: 'left', bold: false, color: '#fff', content: 'First\nSecond\nThird', fontFamily: 'Arial', fontSize: 20,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0, boxWidth: 200, boxHeight: 25, overflow: 'clip' }} value={'First\nSecond\nThird'} zoom={0.33} />);
      expect(document.querySelector('[data-inline-text-overflow="true"]')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toBe(inlineTextBoxCopy.overflow);
      fireEvent.click(screen.getByRole('button', { name: inlineTextBoxCopy.fit }));
      expect(change).toHaveBeenLastCalledWith({ boxHeight: 75 });
      fireEvent.keyDown(screen.getByRole('button', { name: inlineTextBoxCopy.resize }), { key: 'ArrowLeft', shiftKey: true });
      expect(change).toHaveBeenLastCalledWith({ boxWidth: 190 });
    } finally { getContext.mockRestore(); host.remove(); }
  });

  it('extends a point-text input over every newly typed line', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'First\nSecond', fontFamily: 'Arial', fontSize: 24,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value={'First\nSecond'} zoom={1} />);
      const editor = screen.getByRole('textbox').closest('[data-inline-text-editor]') as HTMLElement;
      expect(editor.style.height).toBe('60px');
    } finally { getContext.mockRestore(); }
  });

  it('places the point-text selection at its canonical right-aligned left edge', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'right', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 20,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value="Hello" zoom={1} />);
      const selection = document.querySelector('.bg-accent-veil') as HTMLElement;
      expect(selection.style.left).toBe('-60px');
      expect(selection.style.width).toBe('60px');
    } finally { getContext.mockRestore(); }
  });

  it.each(['ArrowLeft', 'ArrowRight'])('collapses a multiline selection with %s before moving by characters', key => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const inputRef = createRef<HTMLTextAreaElement>();
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Bold color\nTwo lines', fontFamily: 'Arial', fontSize: 24,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value={'Bold color\nTwo lines'} zoom={1} />);
      const input = inputRef.current!;
      fireEvent.keyDown(input, { key });
      const offset = key === 'ArrowLeft' ? 0 : input.value.length;
      expect([input.selectionStart, input.selectionEnd]).toEqual([offset, offset]);
      fireEvent.keyDown(input, { key: key === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft' });
      const next = key === 'ArrowLeft' ? 1 : input.value.length - 1;
      expect([input.selectionStart, input.selectionEnd]).toEqual([next, next]);
      input.setSelectionRange(3, 3);
      fireEvent.select(input);
      fireEvent.keyDown(input, { key: 'ArrowRight' });
      expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4]);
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
