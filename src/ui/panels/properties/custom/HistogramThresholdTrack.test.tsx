// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyHistogramData } from '@/model/Histogram';
import { TooltipProvider } from '@/ui/primitives';

import { HistogramThresholdTrack, histogramAreaPath, type HistogramThresholdTrackProps } from './HistogramThresholdTrack';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function gestures() {
  const log = { created: 0, previews: [] as number[], commits: 0, cancels: 0 };
  const createGesture = () => {
    log.created += 1;
    return { preview: (v: number) => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  return { log, createGesture };
}

function setup(over: Partial<HistogramThresholdTrackProps> = {}, value = 128) {
  const g = gestures();
  const hist = emptyHistogramData(256);
  for (let i = 0; i < 256; i++) hist.luminance[i] = i % 7 + 1;
  const props: HistogramThresholdTrackProps = { label: 'Threshold', value, min: 0, max: 255, step: 1, defaultValue: 128, histogram: hist, createGesture: g.createGesture, ...over };
  render(<TooltipProvider><HistogramThresholdTrack {...props} /></TooltipProvider>);
  const track = screen.getByRole('slider', { name: 'Threshold' });
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 255, height: 48, right: 255, bottom: 48, x: 0, y: 0, toJSON: () => ({}) });
  return { ...g, track };
}

describe('HistogramThresholdTrack', () => {
  it('renders an accessible slider with value text and a readout', () => {
    const { track } = setup();
    expect(track.getAttribute('aria-valuenow')).toBe('128');
    expect(track.getAttribute('aria-valuemin')).toBe('0');
    expect(track.getAttribute('aria-valuemax')).toBe('255');
    expect(track.getAttribute('aria-valuetext')).toBe('128');
    expect(screen.getByLabelText('Threshold value')).toBeTruthy();
  });

  it('renders a flat placeholder for a null histogram and a real area otherwise', () => {
    const flat = histogramAreaPath(null);
    expect(flat).toContain('L256,45');
    expect(histogramAreaPath(emptyHistogramData())).toBe(flat);
    const hist = emptyHistogramData(256);
    hist.luminance[10] = 50;
    expect(histogramAreaPath(hist)).not.toBe(flat);
    setup({ histogram: null });
    expect(screen.getByRole('slider', { name: 'Threshold' })).toBeTruthy();
  });

  it('steps with arrows, Shift, PageUp/PageDown, Home/End and clamps', () => {
    const { track, log } = setup({}, 250);
    fireEvent.keyDown(track, { key: 'ArrowRight' }); fireEvent.keyUp(track, { key: 'ArrowRight' });
    fireEvent.keyDown(track, { key: 'PageUp' }); fireEvent.keyUp(track, { key: 'PageUp' });
    fireEvent.keyDown(track, { key: 'Home' }); fireEvent.keyUp(track, { key: 'Home' });
    fireEvent.keyDown(track, { key: 'End' }); fireEvent.keyUp(track, { key: 'End' });
    expect(log.previews).toEqual([251, 255, 0, 255]);
    expect(log.commits).toBe(4);
    cleanup();
    const shifted = setup({}, 100);
    fireEvent.keyDown(shifted.track, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(shifted.track, { key: 'PageDown' });
    expect(shifted.log.previews).toEqual([110, 100]);
  });

  it('treats a held key as one gesture', () => {
    const { track, log } = setup();
    for (let i = 0; i < 4; i++) fireEvent.keyDown(track, { key: 'ArrowRight' });
    fireEvent.keyUp(track, { key: 'ArrowRight' });
    expect(log.previews).toEqual([129, 130, 131, 132]);
    expect(log.created).toBe(1);
    expect(log.commits).toBe(1);
  });

  it('resets to the default on double-click as one gesture, and never when already there', () => {
    const { track, log } = setup({}, 40);
    fireEvent.doubleClick(track);
    expect(log.previews).toEqual([128]);
    expect(log.commits).toBe(1);
    cleanup();
    const at = setup({}, 128);
    fireEvent.doubleClick(at.track);
    expect(at.log.created).toBe(0);
  });

  it('commits once per drag and reports each live tick', () => {
    const onChange = vi.fn();
    const { track, log } = setup({ onChange });
    fireEvent.pointerDown(track, { button: 0, pointerId: 1, clientX: 50 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 200 });
    expect(log.commits).toBe(0);
    fireEvent.pointerUp(track, { pointerId: 1, clientX: 200 });
    expect(log.created).toBe(1);
    expect(log.previews).toEqual([50, 100, 200]);
    expect(onChange.mock.calls.map(c => c[0])).toEqual([50, 100, 200]);
    expect(log.commits).toBe(1);
    expect(log.cancels).toBe(0);
  });

  it('cancels on Escape and on pointer cancel', () => {
    const { track, log } = setup();
    fireEvent.pointerDown(track, { button: 0, pointerId: 1, clientX: 20 });
    fireEvent.keyDown(track, { key: 'Escape' });
    expect(log.cancels).toBe(1);
    fireEvent.pointerDown(track, { button: 0, pointerId: 2, clientX: 30 });
    fireEvent.pointerCancel(track, { pointerId: 2 });
    expect(log.cancels).toBe(2);
    expect(log.commits).toBe(0);
  });

  it('snaps with Shift and never reacts to the wheel', () => {
    const { track, log } = setup();
    fireEvent.pointerDown(track, { button: 0, pointerId: 1, clientX: 97, shiftKey: true });
    fireEvent.pointerUp(track, { pointerId: 1 });
    expect(log.previews).toEqual([100]);
    fireEvent.wheel(track, { deltaY: -120 });
    expect(log.created).toBe(1);
  });

  it('drops the eased transitions under prefers-reduced-motion', () => {
    const { track } = setup();
    expect(track.parentElement!.getAttribute('data-motion')).toBe('eased');
    expect(track.querySelector('[data-part="handle"]')!.className).toContain('duration-150');
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
    const still = setup();
    expect(still.track.parentElement!.getAttribute('data-motion')).toBe('still');
    expect(still.track.querySelector('[data-part="handle"]')!.className).not.toContain('transition');
  });
});
