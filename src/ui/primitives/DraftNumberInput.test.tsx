// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type FormEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';
import { DraftNumberInput } from './DraftNumberInput';
import { TooltipProvider } from './Tooltip';

afterEach(() => {
  cleanup();
});

describe('DraftNumberInput', () => {
  it('does not overwrite an external value after an untouched focus and blur', () => {
    const onCommit = vi.fn();
    const view = render(<DraftNumberInput label="Width" onCommit={onCommit} value={10} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    fireEvent.focus(input);
    view.rerender(<DraftNumberInput label="Width" onCommit={onCommit} value={5} />);
    fireEvent.blur(input);

    expect((input as HTMLInputElement).value).toBe('5');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('keeps a genuine edit through an external update and commits it with Enter', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const view = render(<DraftNumberInput label="Width" onCommit={onCommit} value={10} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    view.rerender(<DraftNumberInput label="Width" onCommit={onCommit} value={5} />);
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(12);
  });

  it('commits a genuine edit exactly once with an ordinary blur', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" onCommit={onCommit} value={10} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.blur(input);
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(12);
  });

  it('commits and keeps focus in a modal with a custom submit button', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    render(
      <TooltipProvider>
        <Dialog open onOpenChange={vi.fn()} title="Export Image">
          <form onSubmit={onSubmit}>
            <DraftNumberInput label="Width" onCommit={onCommit} value={10} />
            <button type="submit">Export</button>
          </form>
        </Dialog>
      </TooltipProvider>,
    );
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(12);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });

  it('discards a genuine edit with Escape and returns to the current external value', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const view = render(<DraftNumberInput label="Width" onCommit={onCommit} value={10} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    view.rerender(<DraftNumberInput label="Width" onCommit={onCommit} value={5} />);
    await user.keyboard('{Escape}');

    expect((input as HTMLInputElement).value).toBe('5');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('clamps a commit into the bounds the field advertises', () => {
    // Above `max` was never clamped in JS at all: the controlled input went
    // :invalid, the dialog's result guide described an impossible size, and
    // submit failed into a native constraint bubble that is not in our voice.
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" max={16_384} min={1} onCommit={onCommit} value={1024} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    fireEvent.change(input, { target: { value: '99999' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(16_384);

    fireEvent.change(input, { target: { value: '-40' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(1);

    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('leaves a cleared field alone instead of snapping it to the minimum', () => {
    // Backspacing Width used to yield Number('') === 0 -> Math.max(1, 0) -> 1 on
    // every keystroke, dragging the linked height with it under Constrain
    // proportions. A blank draft is an unfinished edit, not a value of 1.
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" max={16_384} min={1} onCommit={onCommit} value={1024} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('skips a commit that clamping turns back into the current value', () => {
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" max={16_384} min={1} onCommit={onCommit} value={1} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  it('resolves inputRef to the focusable input, never the label that wraps it', () => {
    // The trap this exists to close: NumberInput's own forwardRef lands on the
    // <label>, which is not focusable — so a dialog handed that ref would focus
    // nothing and let focus escape the dialog entirely.
    const inputRef = createRef<HTMLInputElement>();
    render(<DraftNumberInput inputRef={inputRef} label="Width" onCommit={vi.fn()} value={10} />);

    expect(inputRef.current).toBe(screen.getByRole('spinbutton', { name: 'Width' }));
    expect(inputRef.current?.tagName).toBe('INPUT');

    inputRef.current?.focus();
    expect(document.activeElement).toBe(inputRef.current);
  });

  it('marks the field while a draft is held so the dialog can give it the first Escape', async () => {
    // Radix dismisses on the capture phase, so a dialog has to be told the
    // draft owns this Escape before it decides to close. The mark is state, not
    // description: it appears with the draft and leaves with it.
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" onCommit={onCommit} value={10} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    expect(input.getAttribute('data-draft-active')).toBeNull();

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    expect(input.getAttribute('data-draft-active')).toBe('true');

    fireEvent.blur(input);
    expect(input.getAttribute('data-draft-active')).toBeNull();
  });

  it('drops an active draft when disabled so re-enabling uses the external value', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const view = render(
      <TooltipProvider>
        <DraftNumberInput label="Width" onCommit={onCommit} tooltip="Edit the width" value={10} />
      </TooltipProvider>,
    );
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    await user.click(input);
    fireEvent.change(input, { target: { value: '12' } });
    view.rerender(
      <TooltipProvider>
        <DraftNumberInput disabled label="Width" onCommit={onCommit} tooltip="Edit the width" value={5} />
      </TooltipProvider>,
    );
    view.rerender(
      <TooltipProvider>
        <DraftNumberInput label="Width" onCommit={onCommit} tooltip="Edit the width" value={5} />
      </TooltipProvider>,
    );

    const enabledInput = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    expect(enabledInput.value).toBe('5');
    fireEvent.blur(enabledInput);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
