// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { ChannelMixerMatrix, mixerFill, type ChannelMixerCell, type ChannelMixerMatrixProps } from './ChannelMixerMatrix';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** jsdom has no PointerEvent, so clientX, button and pointerId would be dropped from fireEvent.pointer*. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}
if (typeof window.PointerEvent === 'undefined') Object.defineProperty(window, 'PointerEvent', { value: TestPointerEvent, configurable: true });

const IDENTITY: Record<ChannelMixerCell, number> = { rr: 1, rg: 0, rb: 0, gr: 0, gg: 1, gb: 0, br: 0, bg: 0, bb: 1 };

function mount(overrides: Partial<ChannelMixerMatrixProps> = {}) {
  const gestures: Array<{ name: ChannelMixerCell; handle: { preview: ReturnType<typeof vi.fn>; commit: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> } }> = [];
  const createGesture = vi.fn((name: ChannelMixerCell): EffectGesture<number> => {
    const handle = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    gestures.push({ name, handle });
    return handle;
  });
  const onChange = vi.fn();
  const view = render(<ChannelMixerMatrix label="Channel Mixer" max={2} min={-2} step={0.01} values={IDENTITY}
    createGesture={createGesture} onChange={onChange} {...overrides} />);
  return { ...view, gestures, createGesture, onChange };
}

const cell = (output: string, source: string) => screen.getByRole('slider', { name: `${output} output from ${source}` });

describe('ChannelMixerMatrix', () => {
  it('renders nine named sliders with range and spoken value', () => {
    mount({ values: { ...IDENTITY, rg: -0.25 } });
    expect(screen.getByRole('group', { name: 'Channel Mixer' })).not.toBeNull();
    expect(screen.getAllByRole('slider')).toHaveLength(9);
    const slider = cell('Red', 'Green');
    expect(slider.getAttribute('aria-valuenow')).toBe('-0.25');
    expect(slider.getAttribute('aria-valuemin')).toBe('-2');
    expect(slider.getAttribute('aria-valuemax')).toBe('2');
    expect(slider.getAttribute('aria-valuetext')).toBe('-25 percent');
  });

  it('draws the fill from zero, leftward for a negative weight', () => {
    expect(mixerFill(1, -2, 2)).toEqual({ start: 0.5, size: 0.25, zero: 0.5 });
    expect(mixerFill(-1, -2, 2)).toEqual({ start: 0.25, size: 0.25, zero: 0.5 });
    mount({ values: { ...IDENTITY, rg: -1 } });
    const bar = document.querySelector('[data-fill="rg"]') as HTMLElement;
    expect(bar.style.transform).toBe('translateX(25%) scaleX(0.25)');
  });

  it('shows row totals and warns only when a row leaves 100%', () => {
    mount({ values: { ...IDENTITY, rg: 0.5 } });
    expect(document.querySelector('[data-sum="r"]')?.textContent).toContain('150%');
    expect(document.querySelector('[data-sum="r"]')?.hasAttribute('data-warn')).toBe(true);
    expect(document.querySelector('[data-sum="g"]')?.hasAttribute('data-warn')).toBe(false);
    expect(screen.getByText('Red output total')).not.toBeNull();
  });

  it('steps from the keyboard, with modifiers, paging, Home and End, clamped to the range', () => {
    const { gestures } = mount();
    const slider = cell('Green', 'Red');
    const press = (key: string, init: object = {}) => { fireEvent.keyDown(slider, { key, ...init }); fireEvent.keyUp(slider, { key }); };
    press('ArrowRight');
    press('ArrowLeft', { shiftKey: true });
    press('ArrowUp', { altKey: true });
    press('PageUp');
    press('End');
    press('Home');
    const previews = gestures.map(g => g.handle.preview.mock.calls[0]?.[0]);
    expect(previews).toEqual([0.01, -0.1, 0.001, 0.1, 2, -2]);
    expect(gestures.every(g => g.handle.commit.mock.calls.length === 1)).toBe(true);
  });

  it('does not open a gesture when a key cannot move the value', () => {
    const { createGesture } = mount({ values: { ...IDENTITY, rr: 2 } });
    fireEvent.keyDown(cell('Red', 'Red'), { key: 'End' });
    expect(createGesture).not.toHaveBeenCalled();
  });

  it('keeps a held arrow as one gesture until key up', () => {
    const { gestures } = mount();
    const slider = cell('Blue', 'Blue');
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    fireEvent.keyDown(slider, { key: 'ArrowDown', repeat: true });
    fireEvent.keyDown(slider, { key: 'ArrowDown', repeat: true });
    expect(gestures).toHaveLength(1);
    expect(gestures[0]?.handle.preview.mock.calls.map(c => c[0])).toEqual([0.99, 0.98, 0.97]);
    expect(gestures[0]?.handle.commit).not.toHaveBeenCalled();
    fireEvent.keyUp(slider, { key: 'ArrowDown' });
    expect(gestures[0]?.handle.commit).toHaveBeenCalledTimes(1);
  });

  it('resets a cell to its default on double-click, and to identity when no default is given', () => {
    const { gestures } = mount({ values: { ...IDENTITY, gg: 0.4, gb: 0.7 } });
    fireEvent.doubleClick(cell('Green', 'Green'));
    fireEvent.doubleClick(cell('Green', 'Blue'));
    expect(gestures.map(g => [g.name, g.handle.preview.mock.calls[0]?.[0], g.handle.commit.mock.calls.length])).toEqual([['gg', 1, 1], ['gb', 0, 1]]);
  });

  it('turns one pointer drag into one gesture and one commit', () => {
    const { gestures, createGesture } = mount();
    const slider = cell('Red', 'Green');
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 110 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 120 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 130, shiftKey: true });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 130 });
    expect(createGesture).toHaveBeenCalledTimes(1);
    const handle = gestures[0]!.handle;
    expect(handle.preview.mock.calls.map(c => c[0])).toEqual([0.1, 0.2, 2]);
    expect(handle.commit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('cancels a drag on Escape and never commits', () => {
    const { gestures } = mount();
    const slider = cell('Red', 'Blue');
    fireEvent.pointerDown(slider, { pointerId: 2, button: 0, clientX: 0 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 20 });
    fireEvent.keyDown(slider, { key: 'Escape' });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 20 });
    expect(gestures[0]?.handle.cancel).toHaveBeenCalledTimes(1);
    expect(gestures[0]?.handle.commit).not.toHaveBeenCalled();
  });

  it('opens a field on a plain click and commits typed math once, in percent', () => {
    const { gestures } = mount({ values: { ...IDENTITY, rr: 0.5 } });
    const slider = cell('Red', 'Red');
    fireEvent.pointerDown(slider, { pointerId: 3, button: 0, clientX: 5 });
    fireEvent.pointerUp(slider, { pointerId: 3, clientX: 5 });
    expect(gestures).toHaveLength(0);
    const field = screen.getByRole('textbox', { name: 'Red output from Red, percent' }) as HTMLInputElement;
    expect(field.value).toBe('50');
    fireEvent.change(field, { target: { value: '*2' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(gestures).toHaveLength(1);
    expect(gestures[0]?.handle.preview).toHaveBeenCalledWith(1);
    expect(gestures[0]?.handle.commit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('clamps a typed entry and drops a typed entry on Escape', () => {
    const { gestures } = mount();
    fireEvent.keyDown(cell('Blue', 'Red'), { key: 'Enter' });
    let field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '900' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(gestures[0]?.handle.preview).toHaveBeenCalledWith(2);
    fireEvent.keyDown(cell('Blue', 'Green'), { key: 'Enter' });
    field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '40' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(gestures).toHaveLength(1);
  });

  it('falls back to onChange(name, value) when no gesture factory is supplied', () => {
    const { onChange } = mount({ createGesture: undefined });
    fireEvent.keyDown(cell('Red', 'Green'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('rg', 0.01);
  });

  it('never reacts to the mouse wheel', () => {
    const { createGesture, onChange } = mount();
    fireEvent.wheel(cell('Red', 'Red'), { deltaY: -100 });
    expect(createGesture).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps easing classes by default and drops them under reduced motion', () => {
    const { unmount } = mount();
    expect(document.querySelector('[data-fill="rr"]')?.className).toContain('duration-150');
    expect(screen.getByRole('group').hasAttribute('data-reduced-motion')).toBe(false);
    unmount();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    mount();
    expect(screen.getByRole('group').hasAttribute('data-reduced-motion')).toBe(true);
    expect(document.querySelector('[data-fill="rr"]')?.className).not.toContain('duration-150');
    expect(cell('Red', 'Red').className).not.toContain('hover:-translate-y-px');
  });
});
