// @vitest-environment jsdom
/**
 * The adjustment slider row (dialog-language.md "Adjustment sliders"): one value on the label row, a softer
 * on-screen span for Exposure, Shift-drag at a quarter speed, and a double-click reset that is one Undo step.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { ScalarSliderControl, sliderOrigin, sliderUiSpan } from './ParameterSliderControls';
import { mapEffectGesture, useEffectDraftGesture } from './useEffectDraftGesture';

const store = () => useEditorStore.getState();
// The Inspector's Exposure track once the second number box is gone: 287px dock less 24px of padding.
const TRACK_WIDTH = 263;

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
  store().setDocument(null);
});
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  store().setDocument(null);
  vi.unstubAllGlobals();
});

const exposureParam = getOpDefinition('exposure').params.find(param => param.name === 'exposure')!;
if (exposureParam.kind !== 'slider') throw new Error('Exposure is a slider');
const exposureSpec = exposureParam;

function openWithExposure() {
  act(() => {
    store().newDocument(20, 20, 'transparent');
    store().addEffectToActiveLayer('exposure');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const exposure = () => store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.exposure as number;
  return { layerId, nodeId, exposure };
}

function Row({ layerId, nodeId }: { layerId: string; nodeId: string }) {
  const value = useEditorStore(state => state.document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.exposure as number);
  const gestures = useEffectDraftGesture(layerId, nodeId);
  return <ScalarSliderControl createGesture={mapEffectGesture(gestures.parameter('exposure'), (next: number) => next)}
    spec={exposureSpec} value={value} onSet={() => {}} />;
}

function renderRow() {
  const opened = openWithExposure();
  render(<TooltipProvider><Row layerId={opened.layerId} nodeId={opened.nodeId} /></TooltipProvider>);
  const thumb = screen.getByRole('slider', { name: 'Exposure' });
  // Radix maps the pointer against the Root's box; jsdom has no layout.
  const root = thumb.closest('[dir]') ?? thumb.parentElement!.parentElement!;
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: TRACK_WIDTH, bottom: 20, width: TRACK_WIDTH, height: 20, toJSON: () => ({}) });
  return { ...opened, root, thumb };
}

function drag(root: Element, fromX: number, toX: number, shift = false) {
  fireEvent.pointerDown(root, { button: 0, buttons: 1, clientX: fromX, pointerId: 1, shiftKey: shift });
  for (let step = 1; step <= 10; step++) {
    fireEvent.pointerMove(root, { buttons: 1, clientX: fromX + ((toX - fromX) * step) / 10, pointerId: 1, shiftKey: shift });
  }
  fireEvent.pointerUp(root, { button: 0, clientX: toX, pointerId: 1, shiftKey: shift });
}

describe('the Inspector adjustment slider row', () => {
  it('maps Exposure ±4 EV across the track and keeps the legal ±8 on the value', () => {
    expect(sliderUiSpan(exposureSpec)).toEqual([-4, 4]);
    // A UI-side map, keyed by op and param: the registry's own range is untouched.
    expect([exposureSpec.min, exposureSpec.max]).toEqual([-8, 8]);
    expect(sliderUiSpan(getOpDefinition('exposure').params.find(param => param.name === 'blackLevel')!)).toBeUndefined();
    expect(sliderOrigin(exposureSpec)).toBe(0);
    expect(sliderOrigin({ min: 0, max: 100 })).toBeUndefined();
  });

  it('prints one value on the label row and drops the second number box', () => {
    renderRow();
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Exposure value' });
    // Typing keeps the legal range.
    expect(field.max).toBe('8');
    expect(field.min).toBe('-8');
    expect(screen.getByRole('slider', { name: 'Exposure' }).getAttribute('aria-valuetext')).toBe('0 stops');
  });

  it('moves a 100px drag from zero by at most the soft span share (was ~8.6 EV over the legal range)', () => {
    const { root, exposure } = renderRow();
    const centre = TRACK_WIDTH / 2;
    drag(root, centre, centre + 100);
    // 100 / 263 of 8 EV = 3.04 EV. Over the legal 16 EV, the same drag on today's 186px track gave 8.6.
    expect(exposure()).toBeGreaterThan(2.5);
    expect(exposure()).toBeLessThanOrEqual(3.05);
  });

  it('moves a Shift-drag at a quarter of the speed', () => {
    const { root, exposure } = renderRow();
    const centre = TRACK_WIDTH / 2;
    drag(root, centre, centre + 100, true);
    expect(exposure()).toBeGreaterThan(0.6);
    expect(exposure()).toBeLessThanOrEqual(0.8);
  });

  it('resets to the default from a label double-click as one history entry', () => {
    const { root, exposure } = renderRow();
    drag(root, TRACK_WIDTH / 2, TRACK_WIDTH / 2 + 60);
    expect(exposure()).not.toBe(0);
    const depth = store().history.undoStack.length;
    fireEvent.doubleClick(screen.getByRole('button', { name: /Exposure/ }));
    expect(exposure()).toBe(0);
    expect(store().history.undoStack.length).toBe(depth + 1);
  });

  it('resets from a thumb double-click as one history entry', () => {
    const { root, exposure } = renderRow();
    drag(root, TRACK_WIDTH / 2, TRACK_WIDTH / 2 - 60);
    expect(exposure()).toBeLessThan(0);
    const depth = store().history.undoStack.length;
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Exposure' }));
    expect(exposure()).toBe(0);
    expect(store().history.undoStack.length).toBe(depth + 1);
  });
});
