// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskComposer, type AskComposerProps } from './AskComposer';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_COPY, askComposerLabel } from './askCopy';

afterEach(cleanup);

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, submitLabel: ASK_COPY.submit, canSubmit: false,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), ...overrides };
}

describe('AskComposer input and composition', () => {
  it('cycles real examples on blur without changing words, caret, or submitting', () => {
    const input = props();
    render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    for (const example of [...ASK_COPY.composerExamples, ASK_COPY.composerExamples[0]]) {
      expect(field.placeholder).toBe(example);
      fireEvent.focus(field);
      expect(field.placeholder).toBe(example);
      fireEvent.blur(field);
    }
    expect(input.onChange).not.toHaveBeenCalled();
    expect(input.onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the example still while composing', () => {
    render(<AskComposer {...props()} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.compositionStart(field);
    fireEvent.blur(field);
    expect(field.placeholder).toBe(ASK_COPY.composerExamples[0]);
    fireEvent.compositionEnd(field);
    fireEvent.blur(field);
    expect(field.placeholder).toBe(ASK_COPY.composerExamples[1]);
  });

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

  it('clears only unsent words from its explicit control and refuses it during IME', () => {
    const input = props({ text: 'Keep natural light', canSubmit: true });
    const mounted = render(<AskComposer {...input} />);
    const clear = screen.getByRole('button', { name: ASK_COPY.clearUnsentWords });
    fireEvent.click(clear);
    expect(input.onClear).toHaveBeenCalledExactlyOnceWith(clear);
    expect(input.onSubmit).not.toHaveBeenCalled();
    expect(input.onChange).not.toHaveBeenCalled();
    fireEvent.compositionStart(screen.getByRole('textbox'));
    fireEvent.click(clear);
    expect(input.onClear).toHaveBeenCalledOnce();
    mounted.rerender(<AskComposer {...input} composing />);
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    fireEvent.compositionEnd(screen.getByRole('textbox'));
    mounted.rerender(<AskComposer {...input} text="" composing={false} />);
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(clear);
    expect(input.onClear).toHaveBeenCalledOnce();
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

/**
 * R94. The composer is one of the three surfaces that give room back on a short
 * column, and the only thing jsdom can prove about a media query is that the
 * rule came from the shared threshold rather than a private copy of a number.
 * What the compaction actually costs is asserted here too: the label and the
 * shortcut hint stay in the accessibility tree, they only stop spending a
 * visible line.
 */
describe('AskComposer short-viewport compaction', () => {
  it('takes every compaction rule from the shared threshold and keeps the hidden lines announced', () => {
    render(<AskComposer {...props({ text: 'warmer' })} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    const form = field.closest('form');
    expect(form?.className).toContain(ASK_SHORT_CHROME.stackGap);
    expect(form?.className).toContain(ASK_SHORT_CHROME.padTop);
    expect(field.className).toContain(ASK_SHORT_CHROME.inputFloor);
    expect(field.className).toContain(ASK_SHORT_CHROME.inputPadding);

    const label = screen.getByText(ASK_COPY.initialLabel);
    const hint = document.getElementById(field.getAttribute('aria-describedby')!.split(' ')[0]!);
    expect(label.className).toContain(ASK_SHORT_CHROME.hideLine);
    expect(hint?.className).toContain(ASK_SHORT_CHROME.hideLine);
    // `sr-only`, never `hidden`: the field keeps its name and its hint at every height.
    expect(label.getAttribute('for')).toBe(field.id);
    expect(hint?.textContent).toBe(ASK_COPY.shortcut);
  });
});

/**
 * G12 — the composer may never be the anonymous control.
 *
 * The visible `<label for>` is the primary name, but it is a label on a
 * TEXTAREA and it loses its visible line on a short viewport, so the field
 * carries the same sentence as its own `aria-label`. One constant
 * (`askComposerLabel`), two readers: these assertions fail if either reader
 * stops rendering it, or if the two ever say different things.
 */
describe('AskComposer accessible name', () => {
  it('names the field from one constant in both request modes, label or no label', () => {
    for (const continuation of [false, true]) {
      cleanup();
      render(<AskComposer {...props({ continuation })} />);
      const name = askComposerLabel(continuation);
      const field = screen.getByRole('textbox', { name }) as HTMLTextAreaElement;
      // Reader one: the visible label, pointing at this field.
      const label = screen.getByText(name);
      expect(label.tagName).toBe('LABEL');
      expect(label.getAttribute('for')).toBe(field.id);
      // Reader two: the field's own name, which survives the label leaving the tree.
      expect(field.getAttribute('aria-label')).toBe(name);
      label.remove();
      expect(screen.getByRole('textbox', { name })).toBe(field);
    }
  });
});
