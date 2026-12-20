// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { isSeedLocked, setSeedLocked } from '@/lib/effect/seedLock';
import { ParamControlList } from './ParamControl';
import { useEffectDraftGesture } from './useEffectDraftGesture';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(type: AdjustmentOpType, withGroup = true) {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer(type);
  const layerId = useEditorStore.getState().document!.activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  useEditorStore.getState().clearHistory();
  let group = null as ReturnType<typeof useEffectDraftGesture>['group'] | null;
  const params = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!.params;
  function List() {
    const current = useEditorStore(state => state.document);
    const node = current!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!;
    const gestures = useEffectDraftGesture(layerId, nodeId);
    group = gestures.group;
    return <ParamControlList createGesture={gestures.parameter} createGroupGesture={withGroup ? gestures.group : undefined} histogram={null}
      node={node} setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, nodeId, name, value)} specs={getOpDefinition(type).params} />;
  }
  render(<TooltipProvider><List /></TooltipProvider>);
  return { params, nodeId, group: () => group!() };
}
const historySize = () => useEditorStore.getState().history.undoStack.length;

describe('custom controls in the parameter list', () => {
  it('renders the angle dial for an angle parameter and steps it as one history entry', () => {
    const { params } = mount('motion-blur');
    expect(document.querySelector('[data-angle-dial="Angle"]')).not.toBeNull();
    const dial = screen.getByRole('slider', { name: 'Angle' });
    dial.focus();
    fireEvent.keyDown(dial, { key: 'ArrowRight' });
    fireEvent.keyUp(dial, { key: 'ArrowRight' });
    expect(params().angle).not.toBe(0);
    expect(historySize()).toBe(1);
  });

  it('renders one point pad for Center X and Y, one slider per axis', () => {
    const { params } = mount('radial-blur');
    expect(document.querySelectorAll('[data-point-pad]')).toHaveLength(1);
    const x = screen.getByRole('slider', { name: 'Center X' });
    expect(x).not.toBe(screen.getByRole('slider', { name: 'Center Y' }));
    x.focus();
    fireEvent.keyDown(x, { key: 'ArrowRight' });
    fireEvent.keyUp(x, { key: 'ArrowRight' });
    expect(params().centerX).not.toBe(0.5);
    expect(params().centerY).toBe(0.5);
    expect(historySize()).toBe(1);
  });

  it('writes both parameters of a pair through one gesture: one history entry, one undo', () => {
    const { params, group } = mount('radial-blur');
    const gesture = group()!;
    expect(gesture.preview({ centerX: 0.2, centerY: 0.9 })).toBe(true);
    expect(gesture.preview({ centerX: 0.25, centerY: 0.8 })).toBe(true);
    expect(historySize()).toBe(0);
    expect(gesture.commit()).toBe(true);
    expect(params().centerX).toBe(0.25);
    expect(params().centerY).toBe(0.8);
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(params().centerX).toBe(0.5);
    expect(params().centerY).toBe(0.5);
  });

  it('keeps separate sliders for the pair when the surface offers no group gesture', () => {
    mount('radial-blur', false);
    expect(document.querySelector('[data-point-pad]')).toBeNull();
    expect(screen.getByRole('slider', { name: 'Center X' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Center Y' })).toBeTruthy();
  });

  it('renders the channel mixer matrix with its nine cells and still lists Monochrome', () => {
    mount('channel-mixer');
    expect(document.querySelectorAll('[data-cell]')).toHaveLength(9);
    expect(screen.getByRole('checkbox', { name: 'Monochrome' })).toBeTruthy();
    expect(screen.queryByRole('slider', { name: 'Red ← Red' })).toBeNull();
  });

  it('renders the white balance pad, the notch stepper and the radius glyph for their parameters', () => {
    mount('color-temperature');
    expect(screen.getByRole('group', { name: 'White balance' })).toBeTruthy();
    cleanup();
    mount('comic');
    expect(document.querySelector('[data-notch-stepper="Levels"]')).not.toBeNull();
    cleanup();
    mount('glow');
    expect(document.querySelector('[data-radius-glyph="radius"]')).not.toBeNull();
    expect(screen.getByRole('slider', { name: 'Radius' })).toBeTruthy();
  });

  it('renders the wave scope above the remaining Waves sliders', () => {
    mount('waves');
    expect(screen.getByRole('group', { name: 'Wave preview' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Phase' })).toBeTruthy();
  });

  it('types a percent-formatted bar in the percent it shows: 50 and 50% both set 50%', () => {
    const { params } = mount('photo-filter');
    const bar = screen.getByRole('slider', { name: 'Density' });
    expect(bar.getAttribute('aria-valuetext')).toBe('25%');
    bar.focus();
    fireEvent.keyDown(bar, { key: 'Enter' });
    const input = screen.getByRole('textbox', { name: 'Density value' }) as HTMLInputElement;
    expect(input.value).toBe('25');
    fireEvent.change(input, { target: { value: '50' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(params().density).toBe(0.5);
    fireEvent.keyDown(bar, { key: 'Enter' });
    const again = screen.getByRole('textbox', { name: 'Density value' });
    fireEvent.change(again, { target: { value: '75%' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(params().density).toBe(0.75);
    expect(historySize()).toBe(2);
  });

  it('holds the seed lock per node in the session store, so Reset can honour it', () => {
    const { nodeId } = mount('noise-rgb');
    fireEvent.click(screen.getByRole('button', { name: 'Lock seed' }));
    expect(isSeedLocked(nodeId)).toBe(true);
    setSeedLocked(nodeId, false);
  });
});
