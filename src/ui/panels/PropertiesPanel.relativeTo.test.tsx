// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

function showLayer(): void {
  const layer = createRasterLayer({ id: 'rel', name: 'Rel', width: 20, height: 10, offset: { x: 0, y: 0 } });
  useEditorStore.getState().setDocument(createDocument({ name: 'Rel', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

function selectRect(): void {
  const mask = new Float32Array(100 * 80);
  for (let y = 10; y < 50; y += 1) for (let x = 40; x < 90; x += 1) mask[y * 100 + x] = 1;
  act(() => useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, mask), 'Seed selection'));
}

beforeEach(() => {
  persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

const historyLength = () => useEditorStore.getState().history.undoStack.length;

it('shows one set of placement buttons and a "Relative to" toggle that starts on Canvas', () => {
  showLayer();
  const toggle = screen.getByRole('radiogroup', { name: 'Relative to' });
  expect(toggle.textContent).toBe('CanvasSelection');
  expect(screen.queryByRole('button', { name: 'Fit layer to selection' })).toBeNull();
  expect(screen.getAllByRole('button', { name: /^(Fit|Fill|Crop|Center) layer (to|in) canvas$/ })).toHaveLength(4);
  expect(screen.queryByText('Fit Canvas')).toBeNull();
  expect(screen.queryByText('Canvas Anchor')).toBeNull();
  expect(screen.getByText('Anchor')).toBeTruthy();
});

it('disables the Selection segment with its reason when nothing is selected', async () => {
  showLayer();
  const selection = screen.getByRole('button', { name: /Selection/ });
  expect(selection.getAttribute('aria-disabled')).toBe('true');
  fireEvent.focus(selection);
  expect((await screen.findByRole('tooltip')).textContent).toBe('Make a selection first');
});

it('Selection targets the selection twins, and one press is one History command', () => {
  showLayer();
  selectRect();
  fireEvent.click(screen.getByRole('radio', { name: 'Selection' }));
  expect(screen.getByRole('button', { name: 'Align layer to selection left' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Snap layer to selection center' })).toBeTruthy();
  const before = historyLength();
  fireEvent.click(screen.getByRole('button', { name: 'Center layer in selection' }));
  expect(historyLength()).toBe(before + 1);
  expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Center layer in selection');
  act(() => useEditorStore.getState().undo());
  expect(historyLength()).toBe(before);
});

it('Canvas presses write one History command each', () => {
  showLayer();
  const before = historyLength();
  fireEvent.click(screen.getByRole('button', { name: 'Center layer in canvas' }));
  expect(historyLength()).toBe(before + 1);
  expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Center layer in canvas');
  act(() => useEditorStore.getState().undo());
  expect(historyLength()).toBe(before);
});
