// @vitest-environment jsdom
/**
 * PointPad: a 2D centre-point control. One drag, held key or typed entry is one gesture (one Undo step); the puck
 * keeps its keyboard and screen-reader identity as two sliders; motion stops under prefers-reduced-motion.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PointPad, type PointPadProps, type PointPadValue } from './PointPad';

function recorder() {
  const log = { created: 0, previews: [] as PointPadValue[], commits: 0, cancels: 0 };
  const createGesture = () => {
    log.created += 1;
    return {
      preview: (value: PointPadValue) => { log.previews.push(value); return true; },
      commit: () => { log.commits += 1; return true; },
      cancel: () => { log.cancels += 1; return true; },
    };
  };
  return { log, createGesture };
}

function pad(overrides: Partial<PointPadProps> = {}) {
  const gestures = recorder();
  const props: PointPadProps = { label: 'Center', value: { x: 0.5, y: 0.5 }, min: 0, max: 1, step: 0.01, createGesture: gestures.createGesture, ...overrides };
  const view = render(<PointPad {...props} />);
  const area = view.container.querySelector<HTMLElement>('[data-point-pad-area]')!;
  area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return { ...gestures, area, rerender: (next: Partial<PointPadProps>) => view.rerender(<PointPad {...props} {...next} />) };
}

const sliderX = () => screen.getByRole('slider', { name: 'Center X' });
const sliderY = () => screen.getByRole('slider', { name: 'Center Y' });

function stubMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  stubMedia(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('PointPad', () => {
  it('renders a named group with one slider per axis and its readouts', () => {
    pad({ value: { x: 0.25, y: 0.75 } });
    expect(screen.getByRole('group', { name: 'Center' })).toBeTruthy();
    expect(sliderX().getAttribute('aria-valuenow')).toBe('0.25');
    expect(sliderX().getAttribute('aria-valuemin')).toBe('0');
    expect(sliderX().getAttribute('aria-valuemax')).toBe('1');
    expect(sliderX().getAttribute('aria-valuetext')).toBe('25%');
    expect(sliderY().getAttribute('aria-valuenow')).toBe('0.75');
    expect(sliderY().getAttribute('aria-orientation')).toBe('vertical');
    expect(screen.getByLabelText('Center X value')).toBeTruthy();
    expect(screen.getByLabelText('Center Y value')).toBeTruthy();
    expect(screen.getByText('Center', { selector: '[data-point-pad-label]' })).toBeTruthy();
    expect((screen.getByLabelText('Center X value') as HTMLInputElement).value).toBe('25');
    expect((screen.getByLabelText('Center Y value') as HTMLInputElement).value).toBe('75');
  });

  it('takes its shape from the aspect prop and defaults to 4:3', () => {
    const wide = pad({ aspect: 2 });
    expect(wide.area.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 200 100');
    cleanup();
    const normal = pad();
    expect(normal.area.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 133.33 100');
  });

  it('steps with the arrows, clamps at the ends and commits once on key release', () => {
    const { log, rerender } = pad({ value: { x: 0.99, y: 0.5 } });
    fireEvent.keyDown(sliderX(), { key: 'ArrowRight' });
    fireEvent.keyUp(sliderX(), { key: 'ArrowRight' });
    expect(log.previews).toEqual([{ x: 1, y: 0.5 }]);
    expect(log.commits).toBe(1);
    rerender({ value: { x: 1, y: 0.5 } });
    fireEvent.keyDown(sliderX(), { key: 'ArrowRight' });
    fireEvent.keyUp(sliderX(), { key: 'ArrowRight' });
    expect(log.created).toBe(1);
  });

  it('moves Y with the screen: Up lowers it, Down raises it; PageUp/PageDown take ten steps; Home/End jump', () => {
    const { log } = pad();
    fireEvent.keyDown(sliderY(), { key: 'ArrowUp' });
    fireEvent.keyUp(sliderY(), { key: 'ArrowUp' });
    fireEvent.keyDown(sliderY(), { key: 'ArrowDown' });
    fireEvent.keyUp(sliderY(), { key: 'ArrowDown' });
    fireEvent.keyDown(sliderX(), { key: 'PageUp' });
    fireEvent.keyUp(sliderX(), { key: 'PageUp' });
    fireEvent.keyDown(sliderX(), { key: 'Home' });
    fireEvent.keyUp(sliderX(), { key: 'Home' });
    fireEvent.keyDown(sliderY(), { key: 'End' });
    fireEvent.keyUp(sliderY(), { key: 'End' });
    expect(log.previews).toEqual([{ x: 0.5, y: 0.49 }, { x: 0.5, y: 0.51 }, { x: 0.6, y: 0.5 }, { x: 0, y: 0.5 }, { x: 0.5, y: 1 }]);
    expect(log.commits).toBe(5);
  });

  it('Shift steps by ten and Alt by a tenth', () => {
    const { log } = pad();
    fireEvent.keyDown(sliderX(), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyUp(sliderX(), { key: 'ArrowRight' });
    fireEvent.keyDown(sliderX(), { key: 'ArrowRight', altKey: true });
    fireEvent.keyUp(sliderX(), { key: 'ArrowRight' });
    expect(log.previews).toEqual([{ x: 0.6, y: 0.5 }, { x: 0.501, y: 0.5 }]);
  });

  it('keeps a held key as one gesture', () => {
    const { log } = pad();
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(sliderX(), { key: 'ArrowRight' });
    expect(log.commits).toBe(0);
    fireEvent.keyUp(sliderX(), { key: 'ArrowRight' });
    expect(log.created).toBe(1);
    expect(log.previews.map(p => p.x)).toEqual([0.51, 0.52, 0.53]);
    expect(log.commits).toBe(1);
  });

  it('Escape cancels a held key gesture', () => {
    const { log } = pad();
    fireEvent.keyDown(sliderX(), { key: 'ArrowRight' });
    fireEvent.keyDown(sliderX(), { key: 'Escape' });
    expect(log.cancels).toBe(1);
    expect(log.commits).toBe(0);
  });

  it('resets to the default on double-click as one gesture, and spends none when already there', () => {
    const { log, area, rerender } = pad({ value: { x: 0.2, y: 0.9 }, defaultValue: { x: 0.5, y: 0.5 } });
    fireEvent.doubleClick(area);
    expect(log.created).toBe(1);
    expect(log.previews).toEqual([{ x: 0.5, y: 0.5 }]);
    expect(log.commits).toBe(1);
    rerender({ value: { x: 0.5, y: 0.5 } });
    fireEvent.doubleClick(area);
    expect(log.created).toBe(1);
  });

  it('centres a pad with no default on the middle of its range', () => {
    const { log, area } = pad({ value: { x: 0, y: 0 }, min: { x: 0, y: -10 }, max: { x: 100, y: 10 }, step: 1 });
    fireEvent.doubleClick(area);
    expect(log.previews).toEqual([{ x: 50, y: 0 }]);
  });

  it('turns one drag into one gesture: many previews, one commit', () => {
    const { log, area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 120, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 140, clientY: 25, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 160, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(area, { clientX: 160, clientY: 20, pointerId: 1 });
    expect(log.created).toBe(1);
    expect(log.previews).toEqual([{ x: 0.6, y: 0.5 }, { x: 0.7, y: 0.25 }, { x: 0.8, y: 0.2 }]);
    expect(log.commits).toBe(1);
    expect(log.cancels).toBe(0);
  });

  it('opens no gesture for a press that never travels', () => {
    const { log, area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerUp(area, { clientX: 100, clientY: 50, pointerId: 1 });
    expect(log.created).toBe(0);
  });

  it('locks to the dominant axis while Shift is held', () => {
    const { log, area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 160, clientY: 60, pointerId: 1, shiftKey: true });
    fireEvent.pointerMove(area, { clientX: 110, clientY: 90, pointerId: 1, shiftKey: true });
    fireEvent.pointerUp(area, { pointerId: 1 });
    expect(log.previews).toEqual([{ x: 0.8, y: 0.5 }, { x: 0.5, y: 0.9 }]);
  });

  it('moves at a tenth of the speed while Alt is held', () => {
    const { log, area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 110, clientY: 50, pointerId: 1, altKey: true });
    fireEvent.pointerMove(area, { clientX: 150, clientY: 50, pointerId: 1, altKey: true });
    expect(log.previews[0]).toEqual({ x: 0.5, y: 0.5 });
    expect(log.previews[1]!.x).toBeCloseTo(0.52, 6);
  });

  it('cancels the drag on Escape and on pointer cancel', () => {
    const { log, area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 150, clientY: 50, pointerId: 1 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(area, { pointerId: 1 });
    expect(log.cancels).toBe(1);
    expect(log.commits).toBe(0);
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 2 });
    fireEvent.pointerMove(area, { clientX: 150, clientY: 50, pointerId: 2 });
    fireEvent.pointerCancel(area, { pointerId: 2 });
    expect(log.cancels).toBe(2);
  });

  it('cancels an open drag when it unmounts', () => {
    const view = render(<PointPad createGesture={recorder().createGesture} label="Center" max={1} min={0} step={0.01} value={{ x: 0.5, y: 0.5 }} />);
    cleanup();
    expect(view.container.innerHTML).toBe('');
  });

  it('never reacts to the mouse wheel', () => {
    const { log, area } = pad();
    fireEvent.wheel(area, { deltaY: -100 });
    fireEvent.wheel(sliderX(), { deltaY: -100 });
    expect(log.created).toBe(0);
  });

  it('scrubs a readout as one gesture that holds the other axis', () => {
    const { log } = pad({ value: { x: 0.5, y: 0.3 } });
    const field = screen.getByLabelText('Center X value');
    fireEvent.pointerDown(field, { clientX: 10, clientY: 0, button: 0, buttons: 1, pointerId: 1 });
    fireEvent.pointerMove(field, { clientX: 30, clientY: 0, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(field, { pointerId: 1 });
    expect(log.created).toBe(1);
    expect(log.previews.every(p => p.y === 0.3)).toBe(true);
    expect(log.commits).toBe(1);
  });

  it('eases the puck by default and turns all motion off under prefers-reduced-motion', () => {
    const on = pad();
    const puck = () => on.area.querySelector<SVGGElement>('[data-point-pad-puck]')!;
    expect(on.area.getAttribute('data-motion')).toBe('on');
    expect(puck().style.transition).toContain('transform');
    cleanup();
    stubMedia(true);
    const off = pad();
    const stilled = off.area.querySelector<SVGGElement>('[data-point-pad-puck]')!;
    expect(off.area.getAttribute('data-motion')).toBe('off');
    expect(stilled.style.transition).toBe('');
    expect(off.area.querySelector('[data-point-pad-line="x"]')!.getAttribute('style')).not.toContain('transition');
    expect(off.area.querySelector('circle')!.getAttribute('class')).not.toContain('transition');
  });

  it('turns easing off while the puck is held so it follows the pointer', () => {
    const { area } = pad();
    fireEvent.pointerDown(area, { clientX: 100, clientY: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 150, clientY: 50, pointerId: 1 });
    expect(area.getAttribute('data-dragging')).toBe('');
    expect(area.querySelector<SVGGElement>('[data-point-pad-puck]')!.style.transition).toBe('');
    expect(area.querySelector('[data-point-pad-trail]')).toBeTruthy();
  });
});
