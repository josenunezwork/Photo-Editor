/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GradientStop } from '@/model/ToolValueTypes';
import type { GradientEditControls } from '@/ui/canvas/hooks/useGradientEdit';

import { GradientLineOverlay } from './GradientLineOverlay';

// jsdom has no PointerEvent, and a plain Event drops the button and position.
vi.stubGlobal('PointerEvent', class extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
});

const LINE = { start: { x: 0, y: 50 }, end: { x: 100, y: 50 } };
const STOPS: GradientStop[] = [
  { id: 'a', offset: 0, color: '#ff0000', opacity: 1 },
  { id: 'b', offset: 0.5, color: '#00ff00', opacity: 1 },
  { id: 'c', offset: 1, color: '#0000ff', opacity: 0.5 },
];

function setup(mode: 'custom' | 'fg-bg' | 'fg-transparent', extra: { reverse?: boolean; stops?: GradientStop[]; mask?: boolean } = {}) {
  let dragging = false;
  const controls = {
    beginDrag: vi.fn(() => { dragging = true; return true; }),
    isDragging: () => dragging,
    dragLine: vi.fn(), dragStops: vi.fn(), setLine: vi.fn(), finish: vi.fn(() => true),
    endDrag: vi.fn(() => { dragging = false; }),
    cancelDrag: vi.fn(() => { dragging = false; return true; }),
  } satisfies GradientEditControls;
  const onStops = vi.fn();
  const onForegroundColor = vi.fn();
  render(
    <GradientLineOverlay
      backgroundColor="#ffffff" controls={controls} foregroundColor="#112233" line={LINE}
      onBackgroundColor={extra.mask ? undefined : vi.fn()} onForegroundColor={extra.mask ? undefined : onForegroundColor} onStops={onStops}
      options={{ gradientColorMode: mode, gradientShape: 'linear', gradientStops: extra.stops ?? STOPS, gradientReverse: extra.reverse ?? false, gradientBlendSpace: 'perceptual' }}
      viewport={{ zoom: 2, panX: 10, panY: 0 }}
    />,
  );
  return { controls, onForegroundColor, onStops };
}
const at = (x: number, y: number, more = {}) => ({ pointerId: 1, button: 0, clientX: x, clientY: y, ...more });

describe('the gradient line on the canvas', () => {
  afterEach(cleanup);

  it('drags an end in photo pixels, without jumping to the pointer', () => {
    const { controls } = setup('fg-bg');
    const end = screen.getByRole('button', { name: 'Gradient end' });
    expect([end.style.left, end.style.top]).toEqual(['210px', '100px']);
    fireEvent.pointerDown(end, at(213, 101));
    fireEvent.pointerMove(end, at(214, 101));
    expect(controls.dragLine).not.toHaveBeenCalled();
    fireEvent.pointerMove(end, at(233, 141));
    expect(controls.dragLine).toHaveBeenLastCalledWith({ start: LINE.start, end: { x: 110, y: 70 } });
    fireEvent.pointerUp(end, at(233, 141));
    expect(controls.endDrag).toHaveBeenCalledOnce();
    fireEvent.click(end);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the color under a click, and swaps ends when reversed', () => {
    const { controls, onForegroundColor } = setup('fg-bg', { reverse: true });
    const end = screen.getByRole('button', { name: 'Gradient end' });
    expect(end.style.backgroundColor).toBe('rgb(17, 34, 51)');
    fireEvent.pointerDown(end, at(210, 100));
    fireEvent.pointerUp(end, at(210, 100));
    fireEvent.click(end);
    expect(screen.getByRole('dialog', { name: 'Gradient end color' })).toBeTruthy();
    const hex = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#445566' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onForegroundColor).toHaveBeenLastCalledWith('#445566');
    expect(controls.dragLine).not.toHaveBeenCalled();
  });

  it('offers no color on a mask, whose ends are always white and black', () => {
    setup('fg-bg', { mask: true });
    fireEvent.click(screen.getByRole('button', { name: 'Gradient start' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('slides a stop along the line and takes it off when pulled away', () => {
    const { controls } = setup('custom');
    const stop = screen.getByRole('button', { name: 'Color stop 2, 50%' });
    fireEvent.pointerDown(stop, at(110, 118));
    fireEvent.pointerMove(stop, at(150, 118));
    expect(controls.dragStops.mock.lastCall![0].map((s: GradientStop) => [s.id, s.offset])).toEqual([['a', 0], ['b', 0.7], ['c', 1]]);
    fireEvent.pointerMove(stop, at(150, 200));
    expect(controls.dragStops.mock.lastCall![0].map((s: GradientStop) => s.id)).toEqual(['a', 'c']);
    // Back on the line before the release: the stop returns.
    fireEvent.pointerMove(stop, at(130, 118));
    expect(controls.dragStops.mock.lastCall![0]).toHaveLength(3);
    fireEvent.pointerUp(stop, at(130, 118));
    expect(controls.endDrag).toHaveBeenCalledOnce();
  });

  it('never drops below two stops', () => {
    const { controls, onStops } = setup('custom', { stops: [STOPS[0]!, STOPS[2]!] });
    const stop = screen.getByRole('button', { name: 'Color stop 1, 0%' });
    fireEvent.keyDown(stop, { key: 'Delete' });
    expect(onStops).not.toHaveBeenCalled();
    fireEvent.pointerDown(stop, at(10, 118));
    fireEvent.pointerMove(stop, at(10, 400));
    expect(controls.dragStops.mock.lastCall![0]).toHaveLength(2);
  });

  it('adds a stop where the line is clicked, in the color already there', () => {
    const { onStops } = setup('custom', { stops: [{ ...STOPS[0]!, color: '#000000' }, { ...STOPS[2]!, color: '#ffffff', opacity: 1 }] });
    fireEvent.click(document.querySelector('[data-gradient-add-stop]')!, { clientX: 110, clientY: 100 });
    const stops = onStops.mock.lastCall![0] as GradientStop[];
    expect(stops).toHaveLength(3);
    expect(stops[1]).toMatchObject({ offset: 0.5, opacity: 1 });
    expect(stops[1]!.color.toLowerCase()).toBe('#808080');
    fireEvent.click(document.querySelector('[data-gradient-add-stop]')!, { clientX: 110, clientY: 100, detail: 2 });
    expect(onStops, 'a double-click adds one stop').toHaveBeenCalledTimes(1);
  });

  it('moves with the arrow keys and deletes a stop', () => {
    const { controls, onStops } = setup('custom');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Gradient start' }), { key: 'ArrowDown', shiftKey: true });
    expect(controls.setLine).toHaveBeenCalledWith({ start: { x: 0, y: 60 }, end: LINE.end });
    const stop = screen.getByRole('button', { name: 'Color stop 2, 50%' });
    fireEvent.keyDown(stop, { key: 'ArrowRight' });
    expect((onStops.mock.lastCall![0] as GradientStop[])[1]!.offset).toBeCloseTo(0.51);
    onStops.mockClear();
    fireEvent.keyDown(stop, { key: 'Backspace', metaKey: true });
    fireEvent.keyDown(stop, { key: 'Backspace', altKey: true });
    expect(onStops).not.toHaveBeenCalled();
    fireEvent.keyDown(stop, { key: 'Backspace' });
    expect((onStops.mock.lastCall![0] as GradientStop[]).map((s) => s.id)).toEqual(['a', 'c']);
  });

  it('keeps a second Delete, on the end that took focus, from reaching the editor', () => {
    setup('custom');
    const reachedEditor = vi.fn();
    window.addEventListener('keydown', reachedEditor);
    const start = screen.getByRole('button', { name: 'Gradient start' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Color stop 2, 50%' }), { key: 'Delete' });
    expect(document.activeElement).toBe(start);
    fireEvent.keyDown(start, { key: 'Delete' });
    expect(reachedEditor).not.toHaveBeenCalled();
    fireEvent.keyDown(start, { key: 'Backspace', metaKey: true });
    expect(reachedEditor).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', reachedEditor);
  });

  it('cancels when the pointer is lost', () => {
    const { controls } = setup('fg-bg');
    const end = screen.getByRole('button', { name: 'Gradient end' });
    fireEvent.pointerDown(end, at(210, 100));
    fireEvent.pointerMove(end, at(240, 100));
    fireEvent.pointerCancel(end, at(240, 100));
    expect(controls.cancelDrag).toHaveBeenCalledOnce();
    expect(controls.endDrag).not.toHaveBeenCalled();
  });
});
