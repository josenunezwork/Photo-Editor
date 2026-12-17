// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MethodValueGlyph, type MethodGlyphKind } from './ProjectMethodLogoControl';

afterEach(cleanup);

// jsdom has no PointerEvent, so a mouse event named like one carries the coordinates.
const pointer = (svg: Element, type: 'pointerdown' | 'pointermove', clientX: number, clientY: number) =>
  fireEvent(svg, new MouseEvent(type, { bubbles: true, clientX, clientY }));

function setup(kind: MethodGlyphKind, props: { value: number; min: number; max: number; step: number; disabled?: boolean }) {
  const onChange = vi.fn();
  const view = render(<MethodValueGlyph kind={kind} onChange={onChange} {...props} />);
  const svg = view.container.querySelector('svg') as SVGSVGElement;
  // 640 x 480 box: one viewBox unit is 10 pixels.
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 480, right: 640, bottom: 480, x: 0, y: 0, toJSON: () => ({}) });
  return { svg, onChange };
}

describe('MethodValueGlyph', () => {
  it('is decoration only', () => {
    const { svg } = setup('margin', { value: 10, min: 5, max: 45, step: 0.5 });
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('tabindex')).toBeNull();
  });

  it('margin: dragging the corner to a quarter of the frame width sets the margin to that percent on its step', () => {
    const { svg, onChange } = setup('margin', { value: 10, min: 5, max: 45, step: 0.5 });
    pointer(svg, 'pointerdown', (4 + 14) * 10, 100);
    expect(onChange).toHaveBeenLastCalledWith(25);
    pointer(svg, 'pointermove', 0, 100);
    expect(onChange).toHaveBeenLastCalledWith(5);
  });

  it('size: the corner measured from the block edge clamps to the limits', () => {
    const { svg, onChange } = setup('size', { value: 22, min: 5, max: 35, step: 1 });
    pointer(svg, 'pointerdown', 0, 100);
    expect(onChange).toHaveBeenLastCalledWith(35);
  });

  it('scale: dragging out sets a clamped enlargement', () => {
    const { svg, onChange } = setup('scale', { value: 1.25, min: 1, max: 1.5, step: 0.05 });
    pointer(svg, 'pointerdown', (6 + 14 * 1.2) * 10, (42 - 14 * 1.2) * 10);
    expect(onChange).toHaveBeenLastCalledWith(1.2);
    pointer(svg, 'pointermove', 630, 5);
    expect(onChange).toHaveBeenLastCalledWith(1.5);
  });

  it('a disabled glyph ignores the pointer, and moves without a press do nothing', () => {
    const disabled = setup('margin', { value: 10, min: 5, max: 45, step: 0.5, disabled: true });
    pointer(disabled.svg, 'pointerdown', 300, 100);
    expect(disabled.onChange).not.toHaveBeenCalled();
    cleanup();
    const idle = setup('inset', { value: 2, min: 0, max: 15, step: 0.5 });
    pointer(idle.svg, 'pointermove', 300, 100);
    expect(idle.onChange).not.toHaveBeenCalled();
  });
});
