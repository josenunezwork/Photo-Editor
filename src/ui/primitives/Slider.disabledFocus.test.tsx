// @vitest-environment jsdom
//
// A focused Slider thumb that turns disabled keeps focus. Disabled with a tooltip, the Slider used
// to render a separate <span role="slider"> stand-in instead of the Radix thumb, and the tooltip
// wrapper existed only when `tooltip` was set, so the focused thumb was unmounted and focus fell to
// the page (Layers: Opacity on Alt+] onto a locked or adjustment layer).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Slider } from './Slider';
import { TooltipProvider } from './Tooltip';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

// jsdom has no pointer capture or layout; Radix's slide needs both, so a press that got through would really move.
Object.assign(Element.prototype, { hasPointerCapture: () => false, releasePointerCapture: () => {}, setPointerCapture: () => {} });

afterEach(cleanup);

describe.each([
  ['with a tooltip and a refusal', 'Opacity'],
  ['with only a refusal', undefined],
])('Slider disabled focus %s', (_name, tooltip) => {
  it('keeps the same focused thumb, marks it aria-disabled and refuses keys and presses', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const view = (disabled: boolean) => (
      <TooltipProvider>
        <Slider disabled={disabled} disabledTooltip="Locked layer" label="Opacity" onChange={onChange}
          onCommit={onCommit} tooltip={tooltip} value={50} />
      </TooltipProvider>
    );
    const { container, rerender } = render(view(false));
    const thumb = screen.getByRole('slider');
    thumb.focus();
    expect(document.activeElement).toBe(thumb);

    rerender(view(true));

    expect(screen.getByRole('slider')).toBe(thumb);
    expect(document.activeElement).toBe(thumb);
    expect(thumb.getAttribute('aria-disabled')).toBe('true');
    expect(thumb.getAttribute('tabindex')).toBe('0');
    expect(thumb.getAttribute('aria-label')).toContain('Opacity');
    const root = container.firstElementChild as HTMLElement;
    root.getBoundingClientRect = () => ({ bottom: 20, height: 20, left: 0, right: 100, top: 0, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    expect(root.classList.contains('cursor-not-allowed')).toBe(true);
    expect(root.classList.contains('opacity-dim')).toBe(true);

    for (const key of ['ArrowRight', 'ArrowLeft', 'End', 'Home', 'PageUp', 'PageDown']) {
      fireEvent.keyDown(thumb, { key });
      fireEvent.keyUp(thumb, { key });
    }
    fireEvent.pointerDown(root, { button: 0, clientX: 10, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(root, { button: 0, clientX: 10, pointerId: 1, pointerType: 'mouse' });
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(thumb);

    rerender(view(false));
    expect(screen.getByRole('slider')).toBe(thumb);
    expect(document.activeElement).toBe(thumb);
    expect(thumb.hasAttribute('aria-disabled')).toBe(false);
    expect(root.classList.contains('opacity-dim')).toBe(false);
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith(51);
  });
});
