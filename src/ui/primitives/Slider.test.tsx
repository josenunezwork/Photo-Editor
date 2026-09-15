// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Slider } from './Slider';
import { TooltipProvider } from './Tooltip';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

afterEach(cleanup);

describe('Slider', () => {
  it('names the enabled slider thumb and exposes a caller-supplied value description', () => {
    const onCommit = vi.fn();
    render(
      <Slider
        ariaLabel="Opacity for 2 selected layers"
        label="Opacity"
        onCommit={onCommit}
        value={72}
        valueText="Mixed"
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Opacity for 2 selected layers' });
    expect(slider.getAttribute('aria-valuenow')).toBe('72');
    expect(slider.getAttribute('aria-valuetext')).toBe('Mixed');

    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenCalledWith(72);
  });

  it('raises the hit band and both thumbs on a coarse pointer, leaving the desktop density alone', () => {
    // Layer opacity, the most-dragged control in the Layers panel, measured 14x14 in a 20px band
    // on the touch tablet. jsdom does no layout, so this is a class pin: Radix's Root takes
    // pointer-down anywhere in the band, which is why the band and the thumb both have to grow.
    const enabled = render(
      <Slider ariaLabel="Opacity for layer" label="Opacity" onCommit={() => {}} value={72} />,
    );
    const thumb = screen.getByRole('slider', { name: 'Opacity for layer' });
    // Radix wraps the thumb in an unclassed positioning span, so the band is the rendered root.
    const root = enabled.container.firstElementChild;

    expect(root?.className).toContain('[@media(pointer:coarse)]:h-10');
    expect(thumb.className).toContain('[@media(pointer:coarse)]:h-6');
    expect(thumb.className).toContain('[@media(pointer:coarse)]:w-6');
    // The fine-pointer path is deliberately unchanged: a 14px thumb in a 20px band is the
    // desktop density every panel in the product was laid out at.
    expect(root?.className).toContain('h-5');
    expect(thumb.className).toContain('h-3.5');

    enabled.unmount();

    // The refusal stand-in is a span wearing the same geometry, so it has to grow with it or the
    // control changes size when it becomes unavailable.
    const { container } = render(
      <TooltipProvider>
        <Slider
          ariaLabel="Opacity for layer"
          disabled
          disabledTooltip="Select a layer to change its opacity."
          label="Opacity"
          value={72}
        />
      </TooltipProvider>,
    );
    const standIn = container.querySelector('[role="slider"]');
    const standInThumb = standIn?.querySelector('[aria-hidden="true"]');

    expect(standIn?.className).toContain('[@media(pointer:coarse)]:h-10');
    expect(standInThumb?.className).toContain('[@media(pointer:coarse)]:h-6');
    expect(standInThumb?.className).toContain('[@media(pointer:coarse)]:w-6');
    expect(standInThumb?.className).toContain('h-3.5');
  });
});
