// @vitest-environment jsdom
//
// A focused TooltipIconButton that turns disabled keeps focus. It used to swap its
// <button> for a <span role="button">, so the focused node was unmounted and focus
// fell to the page (Color panel: Save active color, Clear recent).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from './Tooltip';
import { TooltipIconButton } from './TooltipIconButton';

afterEach(cleanup);

function view(disabled: boolean, onClick: () => void, onPointerDown?: () => void) {
  return (
    <TooltipProvider>
      <TooltipIconButton disabled={disabled} label="Save" onClick={onClick} onPointerDown={onPointerDown} tooltip="Save the color">
        <span aria-hidden="true">+</span>
      </TooltipIconButton>
    </TooltipProvider>
  );
}

describe('TooltipIconButton disabled focus', () => {
  it('keeps the same focused node when it turns disabled and ignores activation', () => {
    const onClick = vi.fn();
    const onPointerDown = vi.fn();
    const { rerender } = render(view(false, onClick, onPointerDown));
    const button = screen.getByRole('button', { name: 'Save' });
    button.focus();
    expect(document.activeElement).toBe(button);

    rerender(view(true, onClick, onPointerDown));

    const after = screen.getByRole('button', { name: 'Save' });
    expect(after).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(after.getAttribute('aria-disabled')).toBe('true');
    expect(after.hasAttribute('disabled')).toBe(false);
    expect(after.className).toContain('opacity-dim');

    fireEvent.click(after);
    fireEvent.pointerDown(after);
    expect(onClick).not.toHaveBeenCalled();
    expect(onPointerDown).not.toHaveBeenCalled();

    rerender(view(false, onClick, onPointerDown));
    expect(screen.getByRole('button', { name: 'Save' })).toBe(button);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
