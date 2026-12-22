// @vitest-environment jsdom
/**
 * Pro-editor feel on the adjustment row: drag the parameter name to scrub the value (Shift x10, Alt x0.1, Escape
 * restores, one History entry on release), and step the typed readout with the arrow keys (Shift x10).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { ScalarSliderControl } from './ParameterSliderControls';
import { mapEffectGesture, useEffectDraftGesture, type EffectGestureFactory } from './useEffectDraftGesture';

const store = () => useEditorStore.getState();
const captured = { set: vi.fn(), release: vi.fn() };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  captured.set = vi.fn();
  captured.release = vi.fn();
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: captured.set },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: captured.release },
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
const spec = exposureParam;

function open() {
  act(() => {
    store().newDocument(20, 20, 'transparent');
    store().addEffectToActiveLayer('exposure');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const exposure = () => store().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.exposure as number;
  return { layerId, nodeId, exposure };
}

function Row({ layerId, nodeId, refuse = false, onSet = () => {} }: { layerId: string; nodeId: string; refuse?: boolean; onSet?: (value: number) => void }) {
  const value = useEditorStore(state => state.document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.exposure as number);
  const gestures = useEffectDraftGesture(layerId, nodeId);
  const factory: EffectGestureFactory<number> = refuse ? () => null : mapEffectGesture(gestures.parameter('exposure'), (next: number) => next);
  return <ScalarSliderControl createGesture={factory} spec={spec} value={value} onSet={onSet} />;
}

function renderRow(options: { refuse?: boolean; onSet?: (value: number) => void } = {}) {
  const opened = open();
  render(<TooltipProvider><Row layerId={opened.layerId} nodeId={opened.nodeId} {...options} /></TooltipProvider>);
  return { ...opened, label: screen.getByRole('button', { name: 'Reset Exposure' }) };
}

function scrub(label: Element, dx: number, modifiers: { shiftKey?: boolean; altKey?: boolean } = {}, release = true) {
  fireEvent.pointerDown(label, { button: 0, buttons: 1, clientX: 100, pointerId: 1 });
  for (let step = 1; step <= 5; step++) fireEvent.pointerMove(label, { buttons: 1, clientX: 100 + (dx * step) / 5, pointerId: 1, ...modifiers });
  if (release) fireEvent.pointerUp(label, { button: 0, clientX: 100 + dx, pointerId: 1 });
}

describe('dragging the parameter name', () => {
  it('shows the resize cursor on the name', () => {
    const { label } = renderRow();
    expect(label.className).toContain('cursor-ew-resize');
  });

  it('brightens the name and says how to reset once the value leaves its default', () => {
    const { label } = renderRow();
    expect(label.title).toBe('Drag to change · double-click to reset');
    expect(label.hasAttribute('data-edited')).toBe(false);
    scrub(label, 40);
    expect(label.hasAttribute('data-edited')).toBe(true);
    expect(label.classList.contains('text-primary')).toBe(true);
    fireEvent.doubleClick(label);
    expect(label.hasAttribute('data-edited')).toBe(false);
  });

  it('changes the value with the drag and commits one History entry on release', () => {
    const { label, exposure } = renderRow();
    const depth = store().history.undoStack.length;
    scrub(label, 40, {}, false);
    // 40px at 4px per step of 0.05 is 0.5; the preview is live before release.
    expect(exposure()).toBeCloseTo(0.5, 5);
    expect(store().effectDraft).not.toBeNull();
    expect(store().history.undoStack.length).toBe(depth);
    fireEvent.pointerUp(label, { button: 0, clientX: 140, pointerId: 1 });
    expect(exposure()).toBeCloseTo(0.5, 5);
    expect(store().effectDraft).toBeNull();
    expect(store().history.undoStack.length).toBe(depth + 1);
    expect(captured.set).toHaveBeenCalledWith(1);
  });

  it('moves ten times as far with Shift and a tenth as far with Alt', () => {
    const { label, exposure } = renderRow();
    scrub(label, 4, { shiftKey: true });
    const shifted = exposure();
    expect(shifted).toBeCloseTo(0.5, 5);
    act(() => { store().undo(); });
    scrub(label, 40, { altKey: true });
    expect(exposure()).toBeCloseTo(0.05, 5);
  });

  it('restores the start value on Escape and records nothing', () => {
    const { label, exposure } = renderRow();
    const depth = store().history.undoStack.length;
    scrub(label, 40, {}, false);
    expect(exposure()).not.toBe(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(exposure()).toBe(0);
    expect(store().effectDraft).toBeNull();
    fireEvent.pointerUp(label, { button: 0, clientX: 140, pointerId: 1 });
    expect(exposure()).toBe(0);
    expect(store().history.undoStack.length).toBe(depth);
  });

  it('opens no gesture for a plain click', () => {
    const { label, exposure } = renderRow();
    const depth = store().history.undoStack.length;
    fireEvent.pointerDown(label, { button: 0, buttons: 1, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(label, { buttons: 1, clientX: 101, pointerId: 1 });
    fireEvent.pointerUp(label, { button: 0, clientX: 101, pointerId: 1 });
    fireEvent.click(label, { detail: 1 });
    expect(store().effectDraft).toBeNull();
    expect(exposure()).toBe(0);
    expect(store().history.undoStack.length).toBe(depth);
  });

  it('stays inert when the parameter refuses a gesture', () => {
    const { label, exposure } = renderRow({ refuse: true });
    scrub(label, 40);
    expect(exposure()).toBe(0);
    expect(store().effectDraft).toBeNull();
  });

  it('ignores a press with another button and never prevents the wheel', () => {
    const { label, exposure } = renderRow();
    fireEvent.pointerDown(label, { button: 2, buttons: 2, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(label, { buttons: 2, clientX: 160, pointerId: 1 });
    fireEvent.pointerUp(label, { button: 2, clientX: 160, pointerId: 1 });
    expect(exposure()).toBe(0);
    // fireEvent returns false when a handler called preventDefault.
    expect(fireEvent.wheel(label, { deltaY: 40 })).toBe(true);
  });

  it('still resets on a double-click as one entry', () => {
    const { label, exposure } = renderRow();
    scrub(label, 40);
    expect(exposure()).not.toBe(0);
    const depth = store().history.undoStack.length;
    fireEvent.doubleClick(label);
    expect(exposure()).toBe(0);
    expect(store().history.undoStack.length).toBe(depth + 1);
  });

  it('lets go of the draft when the row unmounts mid-drag', () => {
    const { label, exposure } = renderRow();
    scrub(label, 40, {}, false);
    cleanup();
    expect(store().effectDraft).toBeNull();
    expect(exposure()).toBe(0);
  });
});

describe('the typed readout', () => {
  const readout = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Exposure value' });

  it('steps with the arrow keys and commits once on Enter', () => {
    const onSet = vi.fn();
    renderRow({ onSet });
    const field = readout();
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('0.1');
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet).toHaveBeenCalledWith(0.1);
  });

  it('steps ten times as far with Shift and down with ArrowDown', () => {
    renderRow();
    const field = readout();
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    expect(field.value).toBe('0.5');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.value).toBe('0.45');
  });

  it('keeps the arrow steps inside the legal range', () => {
    renderRow();
    const field = readout();
    field.focus();
    for (let press = 0; press < 3; press++) fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
    expect(Number(field.value)).toBeGreaterThanOrEqual(-8);
    fireEvent.change(field, { target: { value: '8' } });
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    expect(field.value).toBe('8');
  });

  it('cancels a stepped draft on Escape', () => {
    const onSet = vi.fn();
    renderRow({ onSet });
    const field = readout();
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onSet).not.toHaveBeenCalled();
    expect(field.value).toBe('0');
  });
});
