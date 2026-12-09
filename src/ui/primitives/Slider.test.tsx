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

  it('shows a horizontal-drag cursor over the whole band, and not-allowed when disabled', () => {
    // Radix takes a press anywhere in the band and drags from it, so the arrow cursor undersold it.
    const enabled = render(<Slider ariaLabel="Opacity" label="Opacity" onCommit={() => {}} value={40} />);
    expect(enabled.container.firstElementChild?.className).toContain('cursor-ew-resize');
    expect(enabled.container.firstElementChild?.className).toContain('data-[disabled]:cursor-not-allowed');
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

    const dot = thumb.querySelector('span');

    expect(root?.className).toContain('[@media(pointer:coarse)]:h-10');
    expect(dot?.className).toContain('[@media(pointer:coarse)]:h-6');
    expect(dot?.className).toContain('[@media(pointer:coarse)]:w-6');
    // UX9 G4 class 3: the thumb's own box is the target the census measures, and 14px failed the
    // 24px floor on a fine pointer. The box takes the floor; the dot inside it keeps the 14px
    // desktop density every panel in the product was laid out at.
    expect(root?.className).toContain('h-5');
    expect(thumb.className).toContain('h-6');
    expect(thumb.className).toContain('w-6');
    expect(dot?.className).toContain('h-3.5');
    expect(dot?.className).toContain('w-3.5');
    // Radix's Root ignores a pointer-down on a thumb (it starts a drag) and jumps the value for
    // any other target. A hittable dot made a click on the thumb set a new value: 7.3 where 8 was,
    // measured at Exposure's maximum in `levels-slider.editor-canary.spec.ts`.
    expect(dot?.className).toContain('pointer-events-none');
    // Radix rests a thumb inset from the track's ends by its own width, so widening the box moved
    // the paint. The dot gives that width back: (box - dot) * (fraction - 0.5), zero at the middle
    // and 5px at either end, and zero on a coarse pointer where box and dot are the same size.
    expect(dot?.getAttribute('style')).toContain('translateX(calc(var(--slider-dot-shift) * 0.2200))');
    expect(dot?.className).toContain('[--slider-dot-shift:10px]');
    expect(dot?.className).toContain('[@media(pointer:coarse)]:[--slider-dot-shift:0px]');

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

    const standInDot = standInThumb?.querySelector('span');

    expect(standIn?.className).toContain('[@media(pointer:coarse)]:h-10');
    expect(standInDot?.className).toContain('[@media(pointer:coarse)]:h-6');
    expect(standInDot?.className).toContain('[@media(pointer:coarse)]:w-6');
    expect(standInThumb?.className).toContain('h-6');
    expect(standInDot?.className).toContain('h-3.5');
  });
});
