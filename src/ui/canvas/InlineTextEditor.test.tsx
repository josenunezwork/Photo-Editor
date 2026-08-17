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
});
