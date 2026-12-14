// @vitest-environment jsdom
//
// A focused NumberInput that turns disabled keeps focus. With a tooltip it used to
// render a separate <label role="spinbutton"> readout when disabled, so the focused
// <input> was unmounted, `inputRef` went null and focus fell to the page (Inspector:
// a transform field on Alt+] onto a layer where it is unavailable). Same fix as
// Select.disabledFocus.test.tsx.
import { createRef } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DraftNumberInput } from './DraftNumberInput';
import { NumberInput } from './NumberInput';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

describe.each([
  ['a tooltip and a disabled tooltip', 'Width', 'Select a layer first.'],
  ['only a disabled tooltip', undefined, 'Select a layer first.'],
  ['only a tooltip', 'Width', undefined],
])('NumberInput disabled focus with %s', (_name, tooltip, disabledTooltip) => {
  it('keeps the same focused input, marks it aria-disabled and refuses edits', () => {
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();
    const onKeyDown = vi.fn();
    const onWheel = vi.fn();
    const onBeforeInput = vi.fn();
    const view = (disabled: boolean) => (
      <TooltipProvider>
        <NumberInput disabled={disabled} disabledTooltip={disabledTooltip} inputRef={ref} label="W"
          onBeforeInput={onBeforeInput} onChange={onChange} onKeyDown={onKeyDown} onWheel={onWheel}
          tooltip={tooltip} value={1600} />
      </TooltipProvider>
    );
    const { rerender } = render(view(false));
    const input = screen.getByRole('spinbutton');
    expect(input.tagName).toBe('INPUT');
    input.focus();
    expect(document.activeElement).toBe(input);

    rerender(view(true));

    expect(screen.getByRole('spinbutton')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-disabled')).toBe('true');
    expect(input.hasAttribute('disabled')).toBe(false);
    expect(input.hasAttribute('readonly')).toBe(true);
    expect(ref.current).toBe(input);
    // The accessible name consumers query by is unchanged.
    expect(screen.getByRole('spinbutton', { name: 'W: 1600' })).toBe(input);

    fireEvent.change(input, { target: { value: '12' } });
    const arrow = fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.wheel(input, { deltaY: -100 });
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '7' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(onWheel).not.toHaveBeenCalled();
    expect(onBeforeInput).not.toHaveBeenCalled();
    expect(arrow).toBe(false);
    // Tab still reaches the caller, so focus can leave the field.
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);

    rerender(view(false));
    expect(screen.getByRole('spinbutton')).toBe(input);
    expect(input.hasAttribute('aria-disabled')).toBe(false);
    expect(input.hasAttribute('readonly')).toBe(false);
    fireEvent.change(input, { target: { value: '12' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

it('drops a held draft on disable and does not revive it on re-enable', () => {
  const ref = createRef<HTMLInputElement>();
  const onCommit = vi.fn();
  const view = (disabled: boolean) => (
    <TooltipProvider>
      <DraftNumberInput disabled={disabled} disabledTooltip="Select a layer first." inputRef={ref} label="W"
        onCommit={onCommit} tooltip="Width" value={1600} />
    </TooltipProvider>
  );
  const { rerender } = render(view(false));
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: '900' } });
  expect(input.getAttribute('data-draft-active')).toBe('true');

  rerender(view(true));
  expect(screen.getByRole('spinbutton')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.hasAttribute('data-draft-active')).toBe(false);
  expect(input.value).toBe('1600');

  rerender(view(false));
  expect(screen.getByRole('spinbutton')).toBe(input);
  expect(input.hasAttribute('data-draft-active')).toBe(false);
  expect(input.value).toBe('1600');
  fireEvent.blur(input);
  expect(onCommit).not.toHaveBeenCalled();
});
