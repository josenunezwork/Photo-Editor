// @vitest-environment jsdom
/** What the Adjust panel says for layers other than a plain pixel layer, and its digital layout numbers. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

const raster = (id: string, overrides: Partial<Layer> = {}): Layer =>
  ({ ...createRasterLayer({ id, name: id, width: 80, height: 60 }), ...overrides });

function show(layers: Layer[], activeLayerId = layers[0]!.id): void {
  useEditorStore.getState().setDocument(createDocument({ name: 'Variants', width: 100, height: 80, layers, activeLayerId }));
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}
const notes = () => document.querySelector('[data-inspector-layer-notes]')?.textContent ?? null;

beforeEach(() => {
  persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('layer kinds', () => {
  it('replaces the transform controls of an adjustment layer with one sentence', () => {
    show([raster('Card', { type: 'adjustment' })]);
    expect(screen.getByText(transformGeometryCopy.noTransform)).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: /width/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset layer transform' })).toBeNull();
  });

  it('shows the frame around a group’s layers and moves them together from it', () => {
    show([raster('Card', { parentId: 'Set', offset: { x: 10, y: 0 } }), raster('Fixed', { parentId: 'Set', locked: true }), raster('Set', { type: 'group' })], 'Set');
    const x = screen.getByRole('spinbutton', { name: transformGeometryCopy.set.x }) as HTMLInputElement;
    expect(x.value).toBe('10');
    expect(screen.getByText('1 locked layer stays put')).toBeTruthy();
    fireEvent.focus(x);
    fireEvent.change(x, { target: { value: '25' } });
    fireEvent.blur(x);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.offset.x)).toEqual([25, 0, 0]);
    expect(screen.queryByRole('button', { name: 'Reset layer transform' })).toBeNull();
  });

  it('refuses Reset with a reason while there is nothing to reset, then offers it', () => {
    show([raster('Card')]);
    const reset = () => screen.getByRole('button', { name: 'Reset layer transform' });
    expect(reset().getAttribute('aria-disabled')).toBe('true');
    act(() => useEditorStore.getState().setLayerPosition('Card', 'x', 12));
    expect(reset().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(reset());
    expect(reset().getAttribute('aria-disabled')).toBe('true');
  });
});

describe('layer notes', () => {
  it('says nothing for a plain visible layer', () => {
    show([raster('Card')]);
    expect(notes()).toBeNull();
  });

  it('sums up what limits where the layer shows', () => {
    // The bottom layer has nothing to clip to, so the document drops a clip there.
    show([raster('Base'), raster('Card', { visible: false, hasMask: true, maskEnabled: true, clipToBelow: true })], 'Card');
    expect(notes()).toBe('Hidden · Masked · Clipped to the layer below');
  });

  it('names the one layer that changes when several are selected', () => {
    show([raster('Card'), raster('Shadow')]);
    act(() => useEditorStore.setState({ selectedLayerIds: ['Card', 'Shadow'] }));
    expect(notes()).toBe('2 layers selected. Position applies to all of them, other changes to “Card”.');
  });
});

describe('digital layout numbers', () => {
  it('writes one History step per settled entry, none while typing or for a blank field', () => {
    show([raster('Card')]);
    fireEvent.click(screen.getByRole('button', { name: 'Add frame' }));
    const depth = useEditorStore.getState().history.undoStack.length;
    const frame = () => useEditorStore.getState().document!.layoutFrames[0]!;
    const columns = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Columns' });
    const start = frame().columns;
    columns.focus();
    fireEvent.change(columns, { target: { value: '' } });
    fireEvent.change(columns, { target: { value: '1' } });
    expect(frame().columns).toBe(start);
    fireEvent.change(columns, { target: { value: '6' } });
    fireEvent.blur(columns);
    expect(frame().columns).toBe(6);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
    act(() => useEditorStore.getState().undo());
    expect(frame().columns).toBe(start);
  });
});
