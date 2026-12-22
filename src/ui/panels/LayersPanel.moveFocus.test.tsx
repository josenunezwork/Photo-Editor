// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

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

it('the footer carries no Move down or Move up button; the Move Layer launcher is the one move control', () => {
  openStack(['Base', 'Hero'], 1);
  expect(screen.queryByRole('button', { name: /^Move layer .* (up|down)$/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Move Layer' })).toBeTruthy();
  // Reordering still works through the store (the shortcut path).
  act(() => useEditorStore.getState().moveActiveLayer(-1));
  expect(layerNames()).toEqual(['Hero', 'Base']);
});

it('the Add layer tooltip shows its key as a chip, not in parentheses', async () => {
  openStack(['Base'], 0);
  await userEvent.setup().hover(screen.getByTestId('drive-layers-add'));
  await waitFor(() => { expect(document.querySelector('[data-gimpshop-tooltip] kbd[data-tooltip-shortcut]')).not.toBeNull(); }, { timeout: 3000 });
  expect(document.querySelector('[data-gimpshop-tooltip]')?.textContent).not.toContain('(');
});

it.each([['New Layer', 'Layer 1'], ['New Group', 'Group 1']] as const)(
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
