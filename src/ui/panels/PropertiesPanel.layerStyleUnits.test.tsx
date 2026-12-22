// @vitest-environment jsdom
/**
 * Layer-style rows speak in the units a person reads, not the engine's raw values.
 *
 * Opacity is stored 0..1 but shown and typed as 0..100 %, matching the effect Strength row
 * beside it; Angle reads in degrees and Distance/Size/Width in pixels. The stored params are
 * unchanged, so presets, saved documents and the engine see the same numbers as before.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

function styleParams(): Record<string, number | string | boolean> {
  const state = useEditorStore.getState();
  const layer = state.document?.layers.find((candidate) => candidate.id === state.document?.activeLayerId);
  const style = layer?.styles[0];
  if (!style) throw new Error('Expected a layer style');
  return style.params;
}

/** The row's one figure with the unit printed after it. */
function readout(param: string): string {
  const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow ' + param });
  const row = input.closest('[data-layer-style-param]');
  if (!row) throw new Error('No row for ' + param);
  return input.value + (row.textContent ?? '').replace(param, '');
}

function renderDropShadow(): void {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  useEditorStore.getState().addLayerStyle('drop-shadow');
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
  act(() => useEditorStore.getState().clearHistory());
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('Inspector layer-style units', () => {
  it('shows Drop Shadow opacity 0.75 as 75 %', () => {
    renderDropShadow();
    const styleId = useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().activeLayerId)?.styles[0]?.id;
    if (!styleId) throw new Error('Expected a layer style');
    act(() => useEditorStore.getState().setLayerStyleParam(styleId, 'opacity', 0.75));
    expect(styleParams().opacity).toBe(0.75);
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Opacity' });
    expect(input.value).toBe('75');
    expect(input.max).toBe('100');
    expect(readout('Opacity')).toBe('75%');
    const slider = screen.getByRole('slider', { name: 'Drop Shadow Opacity' });
    expect(slider.getAttribute('aria-valuenow')).toBe('75');
  });

  it('stores a typed 50 as 0.5 in one history entry', () => {
    renderDropShadow();
    const before = styleParams().opacity;
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Opacity' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '50' } });
    fireEvent.blur(input);
    expect(styleParams().opacity).toBe(0.5);
    expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Drop Shadow Opacity']);
    expect(input.value).toBe('50');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '57' } });
    fireEvent.blur(input);
    expect(styleParams().opacity).toBe(0.57);
    expect(input.value).toBe('57');

    // One Undo per typed edit returns the previous stored 0..1 value, not a percent.
    act(() => useEditorStore.getState().undo());
    expect(styleParams().opacity).toBe(0.5);
    expect(input.value).toBe('50');
    act(() => useEditorStore.getState().undo());
    expect(styleParams().opacity).toBe(before);
  });

  it('stores a typed angle in degrees unchanged and one Undo restores it', () => {
    renderDropShadow();
    const before = styleParams().angle;
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Angle' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '-45' } });
    fireEvent.blur(input);
    expect(styleParams().angle).toBe(-45);
    expect(readout('Angle')).toBe('-45°');
    act(() => useEditorStore.getState().undo());
    expect(styleParams().angle).toBe(before);
  });

  it('shows degrees on Angle and pixels on Distance and Size, raw values unchanged', () => {
    renderDropShadow();
    const params = styleParams();
    expect(readout('Angle')).toBe(`${String(params.angle)}°`);
    expect(readout('Distance')).toBe(`${String(params.distance)}px`);
    expect(readout('Size')).toBe(`${String(params.size)}px`);
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Distance' }).value).toBe(String(params.distance));
  });
});
