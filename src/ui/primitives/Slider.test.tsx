// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Slider } from './Slider';
import { TooltipProvider } from './Tooltip';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

if (typeof window.PointerEvent === 'undefined') {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {});
}
Object.assign(Element.prototype, { hasPointerCapture: () => true, releasePointerCapture: () => {}, setPointerCapture: () => {} });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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

  it('keeps the fine-pointer thumb hit box and desktop dot density, enabled and disabled', () => {
    const enabled = render(
      <Slider ariaLabel="Opacity for layer" label="Opacity" onCommit={() => {}} value={72} />,
    );
    const thumb = screen.getByRole('slider', { name: 'Opacity for layer' });
    // Radix wraps the thumb in an unclassed positioning span, so the band is the rendered root.
    const root = enabled.container.firstElementChild;

    const dot = thumb.querySelector('span');

    // UX9 G4 class 3: the thumb's own box is the target the census measures, and 14px failed the
    // 24px floor on a fine pointer. The box takes the floor; the dot inside it keeps the 14px
    // desktop density every panel in the product was laid out at.
    expect(root?.className).toContain('h-5');
    expect(thumb.className).toContain('h-6');
    expect(thumb.className).toContain('w-6');
    expect(dot?.className).toContain('h-4');
    expect(dot?.className).toContain('w-4');
    // Radix's Root ignores a pointer-down on a thumb (it starts a drag) and jumps the value for
    // any other target. A hittable dot made a click on the thumb set a new value: 7.3 where 8 was,
    // measured at Exposure's maximum in `levels-slider.editor-canary.spec.ts`.
    expect(dot?.className).toContain('pointer-events-none');
    // Radix rests a thumb inset from the track's ends by its own width, so widening the box moved
    // the paint. The dot gives that width back: (box - dot) * (fraction - 0.5), zero at the middle
    // and 4px at either end.
    expect(dot?.getAttribute('style')).toContain('translateX(calc(var(--slider-dot-shift) * 0.2200))');
    expect(dot?.className).toContain('[--slider-dot-shift:8px]');

    enabled.unmount();

    // Refused, the control is the same Radix tree (so focus survives the flip), so it keeps the same
    // geometry and only gains the refused look.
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
    const refusedRoot = container.firstElementChild;
    const refusedThumb = screen.getByRole('slider');
    const refusedDot = refusedThumb.querySelector('span');

    expect(refusedThumb.getAttribute('aria-disabled')).toBe('true');
    expect(refusedRoot?.classList.contains('cursor-not-allowed')).toBe(true);
    expect(refusedRoot?.classList.contains('cursor-ew-resize')).toBe(false);
    expect(refusedRoot?.classList.contains('opacity-dim')).toBe(true);
    expect(refusedThumb.className).toContain('h-6');
    expect(refusedDot?.className).toContain('h-4');
  });

  it('draws a centre-zero fill and tick, and keyboard steps from the origin are not snapped back', () => {
    const onChange = vi.fn();
    const { container } = render(
      <Slider label="Exposure" max={8} min={-8} onChange={onChange} origin={0} step={0.05} trackSpan={[-4, 4]} value={0} />,
    );
    const thumb = screen.getByRole('slider', { name: 'Exposure' });
    // The legal range stays on the thumb even though the track spans the softer ±4.
    expect(thumb.getAttribute('aria-valuemin')).toBe('-8');
    expect(thumb.getAttribute('aria-valuemax')).toBe('8');
    expect(container.querySelector('[data-slider-origin]')?.getAttribute('style')).toContain('left: 50%');
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(0.05);
  });

  it('steps a stored value outside the soft span by one step instead of jumping to the span end', () => {
    const onChange = vi.fn();
    render(<Slider label="Exposure" max={8} min={-8} onChange={onChange} origin={0} step={0.05} trackSpan={[-4, 4]} value={6} />);
    const thumb = screen.getByRole('slider', { name: 'Exposure' });
    expect(thumb.getAttribute('aria-valuenow')).toBe('6');
    fireEvent.keyDown(thumb, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(5.95);
  });

  it('eased: the pointer reads the eased track while keys and aria keep the real value', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const { container } = render(<Slider eased label="Size" max={1000} min={1} onChange={onChange} onCommit={onCommit} value={48} />);
    const thumb = screen.getByRole('slider', { name: 'Size' });
    expect(thumb.getAttribute('aria-valuenow')).toBe('48');
    expect(thumb.getAttribute('aria-valuemax')).toBe('1000');
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(49);
    fireEvent.keyDown(thumb, { key: 'ArrowLeft', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(38);
    fireEvent.keyDown(thumb, { key: 'PageUp' });
    expect(onChange).toHaveBeenLastCalledWith(58);
    fireEvent.keyDown(thumb, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(1000);
    fireEvent.keyUp(thumb, { key: 'End' });
    expect(onCommit).toHaveBeenCalledTimes(1);

    const root = container.firstElementChild as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 200, top: 0, bottom: 20, width: 200, height: 20, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(root, { button: 0, clientX: 100, clientY: 10, pointerId: 1 });
    // Halfway along the track is a quarter of the range, not half of it.
    expect(onChange).toHaveBeenLastCalledWith(251);
  });

  describe('value bubble', () => {
    const bubbleOf = (container: HTMLElement) => container.querySelector('[data-slider-bubble]') as HTMLElement | null;

    it('is not rendered at rest, so it cannot duplicate the readout text', () => {
      const { container } = render(<Slider label="Hue" max={180} min={-180} onChange={() => {}} origin={0} value={24} valueText="+24 deg" />);

      expect(container.querySelector('[data-slider-bubble]')).toBeNull();
      const thumb = screen.getByRole('slider', { name: 'Hue' });
      expect(thumb.getAttribute('aria-valuetext')).toBe('+24 deg');
      expect(screen.queryByText('+24 deg')).toBeNull();
    });

    it('is aria-hidden and pointer-transparent while shown', () => {
      const { container } = render(<Slider label="Hue" max={180} min={-180} onChange={() => {}} origin={0} value={24} valueText="+24 deg" />);
      fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'ArrowRight' });
      const bubble = bubbleOf(container) as HTMLElement;

      expect(bubble.getAttribute('aria-hidden')).toBe('true');
      expect(bubble.textContent).toBe('+24 deg');
      expect(bubble.className).toContain('pointer-events-none');
    });

    it('shows during a pointer drag and hides on release, without changing commit timing', () => {
      const onChange = vi.fn();
      const onCommit = vi.fn();
      const { container } = render(<Slider label="Saturation" onChange={onChange} onCommit={onCommit} value={50} />);
      const root = container.firstElementChild as HTMLElement;
      vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 200, top: 0, bottom: 20, width: 200, height: 20, x: 0, y: 0, toJSON: () => ({}) });

      fireEvent.pointerDown(root, { button: 0, clientX: 100, clientY: 10, pointerId: 1 });
      expect(bubbleOf(container)).not.toBeNull();
      expect(onCommit).not.toHaveBeenCalled();

      fireEvent.pointerUp(root, { button: 0, clientX: 100, clientY: 10, pointerId: 1 });
      expect(bubbleOf(container)).toBeNull();
    });

    it('shows while keyboard-stepping and lingers briefly after the key is released', () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const onCommit = vi.fn();
      const { container } = render(<Slider label="Hue" onChange={onChange} onCommit={onCommit} value={50} />);
      const thumb = screen.getByRole('slider', { name: 'Hue' });

      fireEvent.keyDown(thumb, { key: 'ArrowRight' });
      expect(bubbleOf(container)).not.toBeNull();
      expect(onChange).toHaveBeenLastCalledWith(51);

      fireEvent.keyUp(thumb, { key: 'ArrowRight' });
      // Commit is immediate, as before; only the paint lingers, and its timer commits nothing.
      const commitsAtKeyUp = onCommit.mock.calls.length;
      expect(commitsAtKeyUp).toBeGreaterThan(0);
      expect(bubbleOf(container)).not.toBeNull();
      act(() => { vi.advanceTimersByTime(800); });
      expect(onCommit).toHaveBeenCalledTimes(commitsAtKeyUp);
      expect(bubbleOf(container)).toBeNull();
    });

    it('stays hidden on a refused slider and hides on blur', () => {
      const { container, unmount } = render(<Slider label="Hue" onChange={() => {}} value={50} />);
      const thumb = screen.getByRole('slider', { name: 'Hue' });
      fireEvent.keyDown(thumb, { key: 'ArrowRight' });
      expect(bubbleOf(container)).not.toBeNull();
      fireEvent.blur(thumb);
      expect(bubbleOf(container)).toBeNull();
      unmount();

      const refused = render(
        <TooltipProvider><Slider disabled disabledTooltip="Select a layer." label="Hue" value={50} /></TooltipProvider>,
      );
      fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
      expect(bubbleOf(refused.container)).toBeNull();
    });

    it('sits over the dot: shifted by the same fraction the dot is', () => {
      const { container } = render(<Slider label="Hue" max={100} min={0} onChange={() => {}} value={100} />);
      fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'ArrowLeft' });
      expect(bubbleOf(container)?.getAttribute('style')).toContain('translateX(calc(-50% + var(--slider-dot-shift) * 0.5000))');
    });
  });

  it('grows the dot by an eighth over 120ms on a fine pointer hover or press, with no motion under reduced motion', () => {
    render(<Slider label="Hue" onChange={() => {}} value={50} />);
    const dot = screen.getByRole('slider', { name: 'Hue' }).querySelector('span') as HTMLElement;
    expect(dot.className).toContain('[@media(pointer:fine)]:group-hover:[scale:1.125]');
    expect(dot.className).toContain('[@media(pointer:fine)]:group-active:[scale:1.125]');
    expect(dot.className).toContain('duration-150');
    expect(dot.className).toContain('motion-reduce:transition-none');
    // A clearer keyboard focus: a ring around the dot itself, not only the 24px box.
    expect(dot.className).toContain('group-focus-visible/thumb:[box-shadow:0_0_0_2px_var(--bg-panel),0_0_0_4px_var(--accent-hover)');
  });

  it('jumps to the value under a track press and carries on as a drag', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    function Host() {
      const [value, setValue] = useState(10);
      return <Slider label="Hue" max={100} min={0} onChange={(next) => { onChange(next); setValue(next); }} onCommit={onCommit} value={value} />;
    }
    const { container } = render(<Host />);
    const root = container.firstElementChild as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 200, top: 0, bottom: 20, width: 200, height: 20, x: 0, y: 0, toJSON: () => ({}) });

    fireEvent.pointerDown(root, { button: 0, clientX: 150, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(75);
    fireEvent.pointerMove(root, { clientX: 40, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(20);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(root, { button: 0, clientX: 40, clientY: 10, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(20);
  });

  it('a thumb held off-centre keeps its spot under the pointer all along the track, and commits once', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    function Host() {
      const [value, setValue] = useState(50);
      return <Slider fineDrag label="Hue" max={100} min={0} onChange={(next) => { onChange(next); setValue(next); }} onCommit={onCommit} value={value} />;
    }
    const { container } = render(<Host />);
    const root = container.firstElementChild as HTMLElement;
    const thumb = screen.getByRole('slider');
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 116, top: 0, bottom: 20, width: 116, height: 20, x: 0, y: 0, toJSON: () => ({}) });
    // The 16px dot covers 100px of a 116px track, so one px is one value.
    vi.spyOn(thumb.querySelector<HTMLElement>('[data-slider-dot]')!, 'offsetWidth', 'get').mockReturnValue(16);

    fireEvent.pointerDown(thumb, { button: 0, clientX: 63, clientY: 10, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(thumb, { clientX: 64, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(51);
    fireEvent.pointerMove(thumb, { clientX: 23, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(10);
    // Past the end and back: the thumb waits for the spot it was held by.
    fireEvent.pointerMove(thumb, { clientX: 3, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(0);
    fireEvent.pointerMove(thumb, { clientX: 13, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(0);
    fireEvent.pointerMove(thumb, { clientX: 33, clientY: 10, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(20);
    // Shift slows it from where it is, without a jump.
    fireEvent.pointerMove(thumb, { clientX: 33, clientY: 10, pointerId: 1, shiftKey: true });
    fireEvent.pointerMove(thumb, { clientX: 53, clientY: 10, pointerId: 1, shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(25);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(thumb, { button: 0, clientX: 53, clientY: 10, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(25);
  });

  describe('one commit per keyboard gesture', () => {
    function Host({ onCommit, ...rest }: { onCommit: (value: number) => void; max?: number; min?: number; trackSpan?: readonly [number, number] }) {
      const [value, setValue] = useState(4);
      return <Slider label="Hue" max={10} min={0} {...rest} onChange={setValue} onCommit={onCommit} value={value} />;
    }

    it('commits a held arrow, and a page key, once on release', () => {
      const onCommit = vi.fn();
      render(<Host max={100} onCommit={onCommit} />);
      const thumb = screen.getByRole('slider', { name: 'Hue' });
      for (let repeat = 0; repeat < 3; repeat += 1) fireEvent.keyDown(thumb, { key: 'ArrowRight' });
      expect(onCommit).not.toHaveBeenCalled();
      fireEvent.keyUp(thumb, { key: 'ArrowRight' });
      expect(onCommit.mock.calls).toEqual([[7]]);
      fireEvent.keyDown(thumb, { key: 'PageUp' });
      fireEvent.keyUp(thumb, { key: 'PageUp' });
      expect(onCommit.mock.calls).toEqual([[7], [17]]);
    });

    it('commits when focus leaves with the key still down', () => {
      const onCommit = vi.fn();
      render(<Host onCommit={onCommit} />);
      const thumb = screen.getByRole('slider', { name: 'Hue' });
      fireEvent.keyDown(thumb, { key: 'ArrowRight' });
      fireEvent.blur(thumb);
      expect(onCommit.mock.calls).toEqual([[5]]);
    });

    it('steps past the soft track to the legal range, ten at a time with Shift', () => {
      render(<Host max={20} onCommit={() => {}} trackSpan={[0, 4]} />);
      const thumb = screen.getByRole('slider', { name: 'Hue' });
      fireEvent.keyDown(thumb, { key: 'ArrowRight' });
      expect(thumb.getAttribute('aria-valuenow')).toBe('5');
      fireEvent.keyDown(thumb, { key: 'ArrowRight', shiftKey: true });
      expect(thumb.getAttribute('aria-valuenow')).toBe('15');
    });
  });
});
