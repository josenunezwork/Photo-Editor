// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_COPY } from './askCopy';

afterEach(cleanup);

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, submitLabel: ASK_COPY.submit, canSubmit: false,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), ...overrides };
}

describe('AskComposer input and composition', () => {
  it('keeps its textarea, caret and focus while submission becomes unavailable', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const input = props({ inputRef, text: 'less light here', canSubmit: true });
    const rendered = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 7, 'backward');
    rendered.rerender(<AskComposer {...input} continuation canSubmit={false} disabledReason={ASK_COPY.keeping} />);
    expect(screen.getByRole('textbox')).toBe(field);
    expect(inputRef.current).toBe(field);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([2, 7, 'backward']);
    expect(field.readOnly).toBe(false);
    fireEvent.change(field, { target: { value: 'less light everywhere' } });
    expect(input.onChange).toHaveBeenCalledWith('less light everywhere');
    expect(field.getAttribute('aria-describedby')).toContain('-reason');
  });

  it('sends only eligible Cmd/Ctrl+Enter, leaving plain Enter and Escape alone', () => {
    const input = props({ text: 'less warmth', canSubmit: true });
    const rendered = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(input.onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(input.onSubmit).toHaveBeenCalledTimes(2);
    rendered.rerender(<AskComposer {...input} canSubmit={false} />);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    fireEvent.submit(field.closest('form')!);
    expect(input.onSubmit).toHaveBeenCalledTimes(2);
  });

  it('does not submit from IME keyboard or submit events, then resumes normally', () => {
    const input = props({ text: '自然な光', canSubmit: true });
    render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    fireEvent.submit(field.closest('form')!);
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true, keyCode: 229 });
    expect(input.onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(input.onSubmit).toHaveBeenCalledTimes(1);
  });
});
