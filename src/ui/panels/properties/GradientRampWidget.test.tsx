// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GradientRamp } from '@/model/AdjustmentNode';

import { GradientRampWidget } from './GradientRampWidget';
class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
vi.stubGlobal('PointerEvent', PointerEventPolyfill);

import { gradientStopAddLimitReason, gradientStopRemoveMinimumReason } from './gradientRampWidgetCopy';

function ramp(count: number): GradientRamp {
  return {
    stops: Array.from({ length: count }, (_, index) => ({
      id: `stop-${index}`,
      offset: count === 2 ? [0.25, 1][index]! : index / (count - 1),
      color: '#336699',
      opacity: index === 0 ? 0.4 : 1,
    })),
  };
}

function renderWidget(value: GradientRamp) {
  const onSet = vi.fn<(next: GradientRamp) => void>();
  render(<GradientRampWidget createGesture={() => null} onSet={onSet} ramp={value} />);
  return onSet;
}

/** A parent that stores what the widget writes, as ParamControl's store does. */
function StatefulWidget({ initial }: { initial: GradientRamp }) {
  const [value, setValue] = useState(initial);
  return <GradientRampWidget createGesture={() => null} onSet={setValue} ramp={value} />;
}

afterEach(cleanup);

describe('GradientRampWidget', () => {
  it('shows position and opacity as percent with a column header', () => {
    renderWidget(ramp(2));
    expect((screen.getByLabelText('Gradient stop 1 position') as HTMLInputElement).value).toBe('25');
    expect((screen.getByLabelText('Gradient stop 1 opacity') as HTMLInputElement).value).toBe('40');
    expect((screen.getByLabelText('Gradient stop 2 position') as HTMLInputElement).value).toBe('100');
    expect(screen.getByText('Color')).toBeTruthy();
    expect(screen.getByText('Position')).toBeTruthy();
    expect(screen.getByText('Opacity')).toBeTruthy();
    expect(screen.getAllByText('%').length).toBe(4);
  });

  it('stores typed percent as 0-1', () => {
    const onSet = renderWidget(ramp(2));
    const position = screen.getByLabelText('Gradient stop 1 position');
    fireEvent.change(position, { target: { value: '50' } });
    fireEvent.blur(position);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.find((stop) => stop.id === 'stop-0')?.offset).toBe(0.5);

    const opacity = screen.getByLabelText('Gradient stop 2 opacity');
    fireEvent.change(opacity, { target: { value: '30' } });
    fireEvent.blur(opacity);
    expect(onSet).toHaveBeenCalledTimes(2);
    expect(onSet.mock.calls[1]![0].stops.find((stop) => stop.id === 'stop-1')?.opacity).toBeCloseTo(0.3, 10);
  });

  it('keeps Remove reachable at two stops and explains why it is unavailable', async () => {
    const onSet = renderWidget(ramp(2));
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 1' });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect(remove.tabIndex).toBe(0);
    fireEvent.click(remove);
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.focus(remove);
    expect((await screen.findByRole('tooltip')).textContent).toContain(gradientStopRemoveMinimumReason);
    expect(gradientStopRemoveMinimumReason).toBe('A gradient needs at least 2 stops');
  });

  it('removes a stop when more than two remain', () => {
    const onSet = renderWidget(ramp(3));
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 2' });
    expect(remove.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(remove);
    expect(onSet.mock.calls[0]![0].stops.map((stop) => stop.id)).toEqual(['stop-0', 'stop-2']);
  });

  it('explains why Add Stop is unavailable at 32 stops', async () => {
    const onSet = renderWidget(ramp(32));
    const add = screen.getByRole('button', { name: 'Add Stop' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.tabIndex).toBe(0);
    fireEvent.click(add);
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.focus(add);
    expect((await screen.findByRole('tooltip')).textContent).toContain(gradientStopAddLimitReason);
    expect(gradientStopAddLimitReason).toBe('32 stops is the most a gradient can have');
  });

  it('writes a stop colour once when the pick settles, not per picker tick', () => {
    const onSet = renderWidget(ramp(2));
    const color = screen.getByRole('button', { name: 'Gradient stop 1 color' });
    fireEvent.click(color);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    for (const value of ['#110000', '#220000', '#330000']) { fireEvent.change(hex, { target: { value } }); fireEvent.keyDown(hex, { key: 'Enter' }); }
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.click(color);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.find((stop) => stop.id === 'stop-0')?.color).toBe('#330000');
  });

  it('keeps focus on a remaining Remove button after removing a stop', () => {
    render(<StatefulWidget initial={ramp(4)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 3' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(screen.getAllByRole('button', { name: /^Remove gradient stop/ }).length).toBe(3);
    expect(document.activeElement).not.toBe(document.body);
    // The previous stop (now stop 2) takes focus.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove gradient stop 2' }));
  });

  it('moves focus to the next stop when the first stop is removed', () => {
    render(<StatefulWidget initial={ramp(4)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 1' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove gradient stop 1' }));
    expect(document.activeElement?.getAttribute('data-gradient-stop-id')).toBe('stop-1');
  });

  it('moves focus to Add Stop when the remaining Remove buttons become unavailable', () => {
    render(<StatefulWidget initial={ramp(3)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 2' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add Stop' }));
  });

  it('keeps focus on Add Stop when it reaches the stop limit', () => {
    render(<StatefulWidget initial={ramp(31)} />);
    const add = screen.getByRole('button', { name: 'Add Stop' });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    add.focus();
    act(() => { fireEvent.click(add); });
    expect(screen.getAllByRole('button', { name: /^Remove gradient stop/ }).length).toBe(32);
    expect(document.activeElement).toBe(add);
    expect(add.isConnected).toBe(true);
    expect(add.getAttribute('aria-disabled')).toBe('true');
  });
});

const handleOf = (id: string) => globalThis.document.querySelector(`[data-gradient-handle="${id}"]`) as HTMLElement;
const trackEl = () => globalThis.document.querySelector('[data-gradient-track]') as HTMLElement;

/** A 200 by 40 ramp track at the origin, so clientX / 200 is the offset. */
function stubTrack() {
  Object.defineProperty(trackEl(), 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width: 200, height: 40, right: 200, bottom: 40 }),
  });
}

describe('GradientRampWidget handles on the ramp', () => {
  it('adds a stop where the ramp is double-clicked, mixing its neighbours, and selects it', () => {
    const onSet = renderWidget({ stops: [
      { id: 'a', offset: 0, color: '#000000', opacity: 0 },
      { id: 'b', offset: 1, color: '#ffffff', opacity: 1 },
    ] });
    stubTrack();
    fireEvent.doubleClick(globalThis.document.querySelector('[data-gradient-strip]') as HTMLElement, { clientX: 100 });
    expect(onSet).toHaveBeenCalledTimes(1);
    const added = onSet.mock.calls[0]![0].stops.find((stop) => stop.id !== 'a' && stop.id !== 'b')!;
    expect(added.offset).toBe(0.5);
    expect(added.color).toBe('#808080');
    expect(added.opacity).toBe(0.5);
  });

  it('marks the new stop as selected and refuses a double-click at 32 stops', () => {
    render(<StatefulWidget initial={ramp(3)} />);
    stubTrack();
    fireEvent.doubleClick(globalThis.document.querySelector('[data-gradient-strip]') as HTMLElement, { clientX: 150 });
    expect(globalThis.document.querySelectorAll('[data-gradient-handle]').length).toBe(4);
    const selected = globalThis.document.querySelectorAll('[data-gradient-handle][data-selected]');
    expect(selected.length).toBe(1);
    expect(Number((selected[0] as HTMLElement).getAttribute('aria-valuenow'))).toBe(75);
    cleanup();
    const onSet = renderWidget(ramp(32));
    stubTrack();
    fireEvent.doubleClick(globalThis.document.querySelector('[data-gradient-strip]') as HTMLElement, { clientX: 150 });
    expect(onSet).not.toHaveBeenCalled();
  });

  it('moves a stop by the pointer’s travel when it is held off-centre', () => {
    renderWidget(ramp(3));
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 105, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 107, clientY: 20, pointerId: 3 });
    expect(handle.getAttribute('aria-valuenow')).toBe('51');
    fireEvent.pointerUp(handle, { clientX: 107, clientY: 20, pointerId: 3 });
  });

  it('drags a stop along the ramp and writes once on release', () => {
    const onSet = renderWidget(ramp(3));
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 120, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 150, clientY: 22, pointerId: 3 });
    expect(handle.getAttribute('aria-valuenow')).toBe('75');
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { clientX: 150, clientY: 22, pointerId: 3 });
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.find((stop) => stop.id === 'stop-1')?.offset).toBe(0.75);
  });

  it('previews through the draft gesture and commits it once', () => {
    const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    const onSet = vi.fn();
    render(<GradientRampWidget createGesture={() => gesture} onSet={onSet} ramp={ramp(3)} />);
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 120, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 130, clientY: 20, pointerId: 3 });
    fireEvent.pointerUp(handle, { clientX: 130, clientY: 20, pointerId: 3 });
    expect(gesture.preview).toHaveBeenCalledTimes(2);
    expect(gesture.commit).toHaveBeenCalledTimes(1);
    expect(onSet).not.toHaveBeenCalled();
  });

  it('removes a stop dragged well off the ramp, showing a ghost until release', () => {
    const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    const onSet = vi.fn<(next: GradientRamp) => void>();
    render(<GradientRampWidget createGesture={() => gesture} onSet={onSet} ramp={ramp(3)} />);
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 110, clientY: 22, pointerId: 3 });
    expect(handle.hasAttribute('data-removing')).toBe(false);
    fireEvent.pointerMove(handle, { clientX: 110, clientY: 80, pointerId: 3 });
    expect(handle.hasAttribute('data-removing')).toBe(true);
    expect(screen.getByText('Release to remove this stop')).toBeTruthy();
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { clientX: 110, clientY: 80, pointerId: 3 });
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.map((stop) => stop.id)).toEqual(['stop-0', 'stop-2']);
  });

  it('never removes by dragging at two stops, and Escape abandons a drag', () => {
    const onSet = renderWidget(ramp(2));
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 200, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 200, clientY: 90, pointerId: 3 });
    expect(handle.hasAttribute('data-removing')).toBe(false);
    fireEvent.pointerUp(handle, { clientX: 200, clientY: 90, pointerId: 3 });
    expect(onSet).not.toHaveBeenCalled();

    fireEvent.pointerDown(handle, { button: 0, clientX: 200, clientY: 20, pointerId: 4 });
    fireEvent.pointerMove(handle, { clientX: 120, clientY: 20, pointerId: 4 });
    fireEvent.keyDown(handle, { key: 'Escape' });
    fireEvent.pointerUp(handle, { clientX: 120, clientY: 20, pointerId: 4 });
    expect(onSet).not.toHaveBeenCalled();
    expect(handle.getAttribute('aria-valuenow')).toBe('100');
  });

  it('selecting a handle marks it and its row', () => {
    renderWidget(ramp(3));
    const handle = handleOf('stop-2');
    act(() => { handle.focus(); });
    expect(handle.hasAttribute('data-selected')).toBe(true);
    expect(globalThis.document.querySelector('[data-gradient-row="stop-2"]')?.className).toContain('bg-accent-surface');
    expect(handleOf('stop-0').hasAttribute('data-selected')).toBe(false);
  });

  it('moves the selected stop with arrows (Shift for 10) and removes it with Delete', () => {
    render(<StatefulWidget initial={ramp(3)} />);
    const handle = handleOf('stop-1');
    act(() => { handle.focus(); });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.keyUp(handle, { key: 'ArrowRight' });
    expect(handleOf('stop-1').getAttribute('aria-valuenow')).toBe('51');
    fireEvent.keyDown(handleOf('stop-1'), { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyUp(handleOf('stop-1'), { key: 'ArrowLeft' });
    expect(handleOf('stop-1').getAttribute('aria-valuenow')).toBe('41');
    fireEvent.keyDown(handleOf('stop-1'), { key: 'Delete' });
    expect(globalThis.document.querySelectorAll('[data-gradient-handle]').length).toBe(2);
  });

  it('cancels the draft when a dragged stop is released back where it started', () => {
    const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    const onSet = vi.fn();
    render(<GradientRampWidget createGesture={() => gesture} onSet={onSet} ramp={ramp(3)} />);
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 140, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerUp(handle, { clientX: 100, clientY: 20, pointerId: 3 });
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    expect(gesture.commit).not.toHaveBeenCalled();
    expect(onSet).not.toHaveBeenCalled();
  });

  it('cancels an open drag draft when the widget goes away mid-drag', () => {
    const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    const { unmount } = render(<GradientRampWidget createGesture={() => gesture} onSet={vi.fn()} ramp={ramp(3)} />);
    stubTrack();
    const handle = handleOf('stop-1');
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, clientY: 20, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 140, clientY: 20, pointerId: 3 });
    unmount();
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    expect(gesture.commit).not.toHaveBeenCalled();
  });

  it('settles a held arrow-key draft on Escape, on blur and on unmount', () => {
    const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    const { unmount } = render(<GradientRampWidget createGesture={() => gesture} onSet={vi.fn()} ramp={ramp(3)} />);
    const handle = handleOf('stop-1');
    act(() => { handle.focus(); });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.keyDown(handle, { key: 'Escape' });
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(handle, { key: 'ArrowRight' });
    expect(gesture.commit).not.toHaveBeenCalled();

    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.blur(handle);
    expect(gesture.commit).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(handle, { key: 'ArrowRight' });
    expect(gesture.commit).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    unmount();
    expect(gesture.cancel).toHaveBeenCalledTimes(2);
    expect(gesture.commit).toHaveBeenCalledTimes(1);
  });

  it('keeps Delete inert at two stops', () => {
    const onSet = renderWidget(ramp(2));
    fireEvent.keyDown(handleOf('stop-0'), { key: 'Delete' });
    expect(onSet).not.toHaveBeenCalled();
  });
});
