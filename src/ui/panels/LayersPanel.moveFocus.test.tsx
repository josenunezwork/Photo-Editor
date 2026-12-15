// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';
import { LAYER_STACK_END_REASON } from '@/lib/layer/layerAlign';

function openStack(names: readonly string[], activeIndex: number) {
  const layers = names.map((name, index) => createRasterLayer({
    height: 32, id: 'layer-' + index.toString(), name, width: 32,
  }));
  const activeLayerId = layers[activeIndex]?.id ?? null;
  const document = { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId, layers };
  useEditorStore.setState({
    activeEditTarget: activeLayerId ? { kind: 'layer', layerId: activeLayerId } : null,
    activeLayerId,
    document,
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: activeLayerId ? [activeLayerId] : [],
  });
  render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
}

const nextFrame = () => act(async () => { await new Promise((resolve) => { requestAnimationFrame(() => resolve(null)); }); });
const layerNames = () => useEditorStore.getState().document?.layers.map((layer) => layer.name);

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
  vi.restoreAllMocks();
});

it('Move layer down keeps focus on itself and says why once the layer reaches the bottom', () => {
  openStack(['Base', 'Hero'], 1);
  const moveDown = screen.getByRole('button', { name: 'Move layer Hero down' });
  moveDown.focus();

  fireEvent.click(moveDown);

  expect(layerNames()).toEqual(['Hero', 'Base']);
  expect(moveDown.isConnected).toBe(true);
  expect(document.activeElement).toBe(moveDown);
  expect(moveDown.getAttribute('aria-disabled')).toBe('true');
  expect(moveDown.getAttribute('aria-label')).toBe(LAYER_STACK_END_REASON.bottom);

  // Refused: a second press changes nothing.
  const undoDepth = useEditorStore.getState().history.undoStack.length;
  fireEvent.click(moveDown);
  expect(layerNames()).toEqual(['Hero', 'Base']);
  expect(useEditorStore.getState().history.undoStack.length).toBe(undoDepth);
});

it('Move layer up keeps focus on itself and says why once the layer reaches the top', () => {
  openStack(['Base', 'Hero'], 0);
  const moveUp = screen.getByRole('button', { name: 'Move layer Base up' });
  moveUp.focus();

  fireEvent.click(moveUp);

  expect(layerNames()).toEqual(['Hero', 'Base']);
  expect(document.activeElement).toBe(moveUp);
  expect(moveUp.getAttribute('aria-disabled')).toBe('true');
  expect(moveUp.getAttribute('aria-label')).toBe(LAYER_STACK_END_REASON.top);
  // The opposite direction is still offered.
  expect(screen.getByRole('button', { name: 'Move layer Base down' }).getAttribute('aria-disabled')).not.toBe('true');
});

it.each([['Add layer', 'Layer 1'], ['Add group', 'Group 1']] as const)(
  '%s from the empty stack focuses the new row', async (buttonName, rowName) => {
    openStack([], -1);
    const add = screen.getByRole('button', { name: buttonName });
    add.focus();

    fireEvent.click(add);
    await nextFrame();

    const newRow = screen.getByRole('row', { name: new RegExp('^' + rowName) });
    expect(document.activeElement).toBe(newRow);
  },
);

it('F2 on a focused row starts renaming that layer', () => {
  openStack(['Base', 'Hero'], 1);
  const row = screen.getByRole('row', { name: /^Base/ });
  row.focus();

  fireEvent.keyDown(row, { key: 'F2' });

  const field = within(screen.getByRole('row', { name: /^Base/ })).getByRole('textbox', { name: 'Rename Base' });
  expect(document.activeElement).toBe(field);
});
