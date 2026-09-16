// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';

import { InlineTextEditor } from './InlineTextEditor';

describe('InlineTextEditor deferred mount', () => {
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
