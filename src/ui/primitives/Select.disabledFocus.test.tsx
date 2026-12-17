// @vitest-environment jsdom
//
// A focused Select trigger that turns disabled keeps focus. It used to render a
// separate <span role="button"> when disabled with a tooltip (dropping triggerRef) and
// native `disabled` otherwise, so the focused trigger was unmounted or blurred and
// focus fell to the page (Layers: Blend mode on Alt+] onto an adjustment layer).
import { createRef } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Select } from './Select';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

const OPTIONS = [{ label: 'Normal', value: 'normal' }, { label: 'Multiply', value: 'multiply' }];

describe.each([
  ['with a tooltip', 'Blending mode'],
  ['without a tooltip', undefined],
])('Select disabled focus %s', (_name, tooltip) => {
  it('keeps the same focused trigger, marks it aria-disabled and refuses to open', () => {
    const triggerRef = createRef<HTMLButtonElement>();
    const onOpenChange = vi.fn();
    const onChange = vi.fn();
    const view = (disabled: boolean) => (
      <TooltipProvider>
        <Select disabled={disabled} label="Blend mode" onChange={onChange} onOpenChange={onOpenChange}
          options={OPTIONS} tooltip={tooltip} triggerRef={triggerRef} value="normal" />
      </TooltipProvider>
    );
    const { rerender } = render(view(false));
    const trigger = screen.getByRole('combobox');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    rerender(view(true));

    expect(screen.getByRole('combobox')).toBe(trigger);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(trigger.hasAttribute('disabled')).toBe(false);
    expect(triggerRef.current).toBe(trigger);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: ' ' });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    rerender(view(false));
    expect(screen.getByRole('combobox')).toBe(trigger);
    expect(trigger.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});

it('keeps the trigger mounted when only a disabled tooltip is given', () => {
  const view = (disabled: boolean) => (
    <TooltipProvider>
      <Select disabled={disabled} disabledTooltip="Pick a layer first" label="Blend mode" options={OPTIONS} value="normal" />
    </TooltipProvider>
  );
  const { rerender } = render(view(false));
  const trigger = screen.getByRole('combobox');
  trigger.focus();
  rerender(view(true));
  expect(screen.getByRole('combobox')).toBe(trigger);
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-label')).toBe('Blend mode: Normal');
});
