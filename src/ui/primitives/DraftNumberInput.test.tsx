// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState, type FormEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';
import { DraftNumberInput, type DraftNumberInputProps } from './DraftNumberInput';
import { TooltipProvider } from './Tooltip';

afterEach(() => {
  cleanup();
});

describe('DraftNumberInput', () => {
  it('shows mixed values as a dash and commits any number typed over them, the first value included', () => {
    const onCommit = vi.fn();
    render(<TooltipProvider><DraftNumberInput label="Size" math mixed onCommit={onCommit} value={24} /></TooltipProvider>);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size' });
    expect([field.value, field.placeholder, field.getAttribute('aria-valuetext')]).toEqual(['', '—', 'Mixed']);
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: '*2' } });
    fireEvent.blur(field);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '24' } });
    fireEvent.blur(field);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(24);
  });

  describe('canonical text when a draft ends', () => {
    function StatefulField({ max, onCommit, start }: { max?: number; onCommit: (value: number) => void; start: number }) {
      const [value, setValue] = useState(start);
      return (
        <DraftNumberInput
          label="Spacing"
          max={max}
          onCommit={(next) => {
            onCommit(next);
            setValue(next);
          }}
          value={value}
        />
      );
    }

    it('rewrites "05" over 5 to "5" on blur without committing', async () => {
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<StatefulField onCommit={onCommit} start={5} />);
      const input = screen.getByRole('spinbutton', { name: 'Spacing' }) as HTMLInputElement;

      await user.click(input);
      fireEvent.change(input, { target: { value: '05' } });
      expect(input.value).toBe('05');
      fireEvent.blur(input);

      expect(onCommit).not.toHaveBeenCalled();
      expect(input.value).toBe('5');
    });

    it('commits "007" over 10 once as 7 and shows "7"', async () => {
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<StatefulField onCommit={onCommit} start={10} />);
      const input = screen.getByRole('spinbutton', { name: 'Spacing' }) as HTMLInputElement;

      await user.click(input);
      fireEvent.change(input, { target: { value: '007' } });
      fireEvent.blur(input);

      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledWith(7);
      expect(input.value).toBe('7');
    });

    it('restores "10" after Escape reverts "010" outside a modal', async () => {
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<StatefulField onCommit={onCommit} start={10} />);
      const input = screen.getByRole('spinbutton', { name: 'Spacing' }) as HTMLInputElement;

      await user.click(input);
      fireEvent.change(input, { target: { value: '010' } });
      fireEvent.keyDown(input, { key: 'Escape' });

      expect(onCommit).not.toHaveBeenCalled();
      expect(input.value).toBe('10');
    });

    it('shows the clamped "200" after "999" with max 200', async () => {
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<StatefulField max={200} onCommit={onCommit} start={50} />);
      const input = screen.getByRole('spinbutton', { name: 'Spacing' }) as HTMLInputElement;

      await user.click(input);
      fireEvent.change(input, { target: { value: '999' } });
      fireEvent.blur(input);

      expect(onCommit).toHaveBeenCalledWith(200);
      expect(input.value).toBe('200');
    });

    it('shows "200" after "0300" at max 200 is clamped to the current value without committing', async () => {
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<StatefulField max={200} onCommit={onCommit} start={200} />);
      const input = screen.getByRole('spinbutton', { name: 'Spacing' }) as HTMLInputElement;

      await user.click(input);
      fireEvent.change(input, { target: { value: '0300' } });
      fireEvent.blur(input);

      expect(onCommit).not.toHaveBeenCalled();
      expect(input.value).toBe('200');
    });

    it('still forwards the caller inputRef to the input', () => {
      const inputRef = createRef<HTMLInputElement>();
      render(<DraftNumberInput inputRef={inputRef} label="Width" onCommit={vi.fn()} value={3} />);
      expect(inputRef.current).toBe(screen.getByRole('spinbutton', { name: 'Width' }));
    });
  });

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

    fireEvent.change(input, { target: { value: '-4000' } });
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

describe('DraftNumberInput label scrub', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(value = 10, extra: { min?: number; max?: number; step?: number } = {}) {
    // jsdom ships no PointerEvent; without one fireEvent drops `clientX`.
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" min={0} max={500} step={1} {...extra} onCommit={onCommit} value={value} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    const grip = screen.getByText('Width');
    return { grip, input, onCommit };
  }

  it('drags the label to change the value and commits once on release', () => {
    const { grip, input, onCommit } = setup();
    expect(grip.className).toContain('cursor-ew-resize');
    expect(grip.hasAttribute('data-scrub-label')).toBe(true);

    fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 120, pointerId: 1 });
    expect(input.value).toBe('15');
    fireEvent.pointerMove(grip, { clientX: 140, pointerId: 1 });
    expect(input.value).toBe('20');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(grip, { clientX: 140, pointerId: 1 });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(20);
    // The click that ends the drag does not hand the field the caret.
    fireEvent.click(grip);
    expect(document.activeElement).not.toBe(input);
  });

  it('commits once for a drag on the figure itself, and nothing when Escape ends it', () => {
    const { input, onCommit } = setup(64);
    const drag = () => {
      fireEvent.pointerDown(input, { button: 0, clientX: 0, pointerId: 1 });
      fireEvent.pointerMove(input, { clientX: 20, pointerId: 1 });
      fireEvent.pointerMove(input, { clientX: 40, pointerId: 1 });
    };
    drag();
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.pointerUp(input, { pointerId: 1 });
    expect(onCommit).not.toHaveBeenCalled();
    drag();
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(input, { pointerId: 1 });
    expect(onCommit.mock.calls).toEqual([[74]]);
  });

  it('Shift is ten times coarser, Alt finer, and both stay inside the field bounds', () => {
    const { grip, input, onCommit } = setup(10, { step: 0.5 });
    fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 108, pointerId: 1, shiftKey: true });
    expect(input.value).toBe('20');
    fireEvent.pointerMove(grip, { clientX: 140, pointerId: 1, altKey: true });
    expect(input.value).toBe('10.5');
    fireEvent.pointerMove(grip, { clientX: 9000, pointerId: 1, shiftKey: true });
    expect(input.value).toBe('500');
    fireEvent.pointerUp(grip, { clientX: 9000, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledWith(500);
  });

  it('Escape during a drag cancels: nothing commits and the field shows its value', () => {
    const { grip, input, onCommit } = setup();
    fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 160, pointerId: 1 });
    expect(input.value).toBe('25');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(grip, { clientX: 160, pointerId: 1 });
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('10');
  });

  it('a plain click on the label still focuses the field for typing', async () => {
    const user = userEvent.setup();
    const { grip, input, onCommit } = setup();
    await user.click(grip);
    expect(document.activeElement).toBe(input);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('one behaviour for every number field', () => {
  function Host({ start = 2.5, onCommit = () => {} }: { start?: number; onCommit?: (value: number) => void }) {
    const [value, setValue] = useState(start);
    return <DraftNumberInput label="Width" max={100} min={0} onCommit={(next) => { onCommit(next); setValue(next); }} step={1} value={value} />;
  }

  it('steps by one from the figure shown on a plain arrow, not onto the grid from the minimum', () => {
    const onCommit = vi.fn();
    render(<Host onCommit={onCommit} />);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Width' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('3.5');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(field);
    expect(onCommit.mock.calls).toEqual([[3.5]]);
  });

  it('holds no draft for an arrow at the bound', () => {
    render(<Host start={100} />);
    const field = screen.getByRole('spinbutton', { name: 'Width' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.hasAttribute('data-draft-active')).toBe(false);
  });

  it('describes the field with why its number changed, until the next number', () => {
    render(<Host />);
    const field = screen.getByRole('spinbutton', { name: 'Width' });
    const reason = () => document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
    fireEvent.change(field, { target: { value: '900' } });
    fireEvent.blur(field);
    expect(reason()).toBe('You typed 900. The maximum is 100.');
    fireEvent.change(field, { target: { value: '40' } });
    fireEvent.blur(field);
    expect(reason()).toBeNull();
  });

  it('a wheel over the focused field scrolls nothing into the number', () => {
    render(<DraftNumberInput label="Width" math={false} onCommit={() => {}} value={2.5} />);
    const field = screen.getByRole('spinbutton', { name: 'Width' });
    expect(fireEvent.wheel(field, { deltaY: 10 })).toBe(true);
    field.focus();
    expect(fireEvent.wheel(field, { deltaY: 10 })).toBe(false);
  });

  it('tells the caller what the text reads as so far, and takes it back when it is dropped', () => {
    const onDraftValue = vi.fn();
    const onCommit = vi.fn();
    render(<DraftNumberInput label="Width" math max={100} min={0} onCommit={onCommit} onDraftValue={onDraftValue} value={50} />);
    const field = screen.getByRole('spinbutton', { name: 'Width' });
    fireEvent.change(field, { target: { value: '/2' } });
    fireEvent.change(field, { target: { value: '900' } });
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(onDraftValue.mock.calls).toEqual([[25], [100], [null], [null]]);
    expect(onCommit).not.toHaveBeenCalled();

    onDraftValue.mockClear();
    fireEvent.change(field, { target: { value: '40' } });
    fireEvent.blur(field);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(40);
    expect(onDraftValue.mock.calls).toEqual([[40]]);
  });

  it('stops a modal primary click when blur clamps an out-of-range value, then submits on the next click', () => {
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault());
    const onClamp = vi.fn();
    function ModalHost() {
      const [width, setWidth] = useState(1600);
      return (
        <TooltipProvider>
          <Dialog
            footer={<button form="size-form" type="submit">Create Canvas</button>}
            onOpenChange={vi.fn()}
            open
            title="New Canvas"
          >
            <form id="size-form" onSubmit={onSubmit}>
              <DraftNumberInput label="Width" max={16_384} min={1} onClamp={onClamp} onCommit={setWidth} value={width} />
            </form>
          </Dialog>
        </TooltipProvider>
      );
    }
    render(<ModalHost />);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Width' });
    const submit = screen.getByRole('button', { name: 'Create Canvas' });

    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.blur(field, { relatedTarget: submit });
    fireEvent.click(submit);

    expect(onClamp).toHaveBeenCalledExactlyOnceWith(0, 1);
    expect(field.value).toBe('1');
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.pointerDown(submit);
    fireEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('flags invalid and out-of-range drafts live and clears them when valid or reverted', () => {
    const onDraftProblem = vi.fn();
    render(<DraftNumberInput label="Width" math max={8192} min={1} onCommit={vi.fn()} onDraftProblem={onDraftProblem} value={1000} />);
    const field = screen.getByRole('spinbutton', { name: 'Width' });

    fireEvent.change(field, { target: { value: '0' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(onDraftProblem).toHaveBeenLastCalledWith({ bound: 1, kind: 'below-min', typed: 0 });

    fireEvent.change(field, { target: { value: '999999' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(onDraftProblem).toHaveBeenLastCalledWith({ bound: 8192, kind: 'above-max', typed: 999999 });

    fireEvent.change(field, { target: { value: 'abc' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(onDraftProblem).toHaveBeenLastCalledWith({ kind: 'invalid', text: 'abc' });

    fireEvent.change(field, { target: { value: '1200' } });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(onDraftProblem).toHaveBeenLastCalledWith(null);
  });

  it('does not call the first digit of a number wrong while more digits can follow', () => {
    render(<DraftNumberInput label="Font size" math max={2000} min={6} onCommit={vi.fn()} value={48} />);
    const field = screen.getByRole('spinbutton', { name: 'Font size' });
    fireEvent.change(field, { target: { value: '1' } });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(field, { target: { value: '0' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('what a number field reads', () => {
  afterEach(cleanup);

  it('takes "-5" away where negatives cannot be held, and reads its unit and a share of its range', () => {
    const onCommit = vi.fn();
    const type = (text: string, props: Partial<DraftNumberInputProps> = {}) => {
      onCommit.mockClear();
      render(<DraftNumberInput label="Amount" max={200} min={0} onCommit={onCommit} step={1} unit="px" value={64} {...props} />);
      const field = screen.getByRole('spinbutton');
      fireEvent.change(field, { target: { value: text } });
      fireEvent.blur(field);
      cleanup();
      return onCommit.mock.calls.flat();
    };
    expect(type('-5')).toEqual([59]);
    expect(type('-5', { min: -100 })).toEqual([-5]);
    expect(type('80 px')).toEqual([80]);
    expect(type('50%')).toEqual([100]);
    expect(type('50%', { unit: '%' })).toEqual([50]);
    expect(type('80 kg')).toEqual([]);
  });
});
