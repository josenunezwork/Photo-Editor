// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const size = { height: 32, width: 32 };
const raster = (id: string, extra: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ ...size, id, name: id }), ...extra }) as Layer;
const group = (id: string): Layer => createGroupLayer({ ...size, id, name: id });

/** Layers are listed bottom to top, as the document stores them. */
function openStack(layers: Layer[], activeLayerId: string) {
  useEditorStore.setState({ history: createHistoryState(), hubOpen: false, layerThumbnails: {} });
  useEditorStore.getState().setDocument({ ...createDocument({ ...size, name: 'Stack' }), activeLayerId, layers });
  useEditorStore.getState().setLayerSelection([activeLayerId], activeLayerId);
  render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
}

const row = (name: string) => screen.getByRole('row', { name });
const store = () => useEditorStore.getState();
const nextFrame = () => act(async () => { await new Promise((resolve) => { requestAnimationFrame(() => resolve(null)); }); });
const focusRow = (name: string) => act(() => row(name).focus());

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
  vi.restoreAllMocks();
});

describe('one Tab stop, arrows inside', () => {
  it('gives the list a single Tab stop, on the active row', () => {
    openStack([raster('Base'), raster('Hero', { locked: true, hasMask: true })], 'Hero');
    const stops = [...screen.getByRole('treegrid').querySelectorAll<HTMLElement>('[tabindex="0"], button:not([tabindex])')];
    expect(stops).toEqual([row('Hero')]);
  });

  it('reaches the eye, pixels, mask and lock with Right, and comes back with Left or Escape', () => {
    openStack([raster('Base'), raster('Hero', { locked: true, hasMask: true })], 'Hero');
    focusRow('Hero');
    const cell = () => (document.activeElement as HTMLElement).dataset.layerCell;
    fireEvent.keyDown(row('Hero'), { key: 'ArrowRight' });
    const visited = [cell()];
    for (let step = 0; step < 4; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      visited.push(cell());
    }
    expect(visited).toEqual(['visibility', 'pixels', 'mask', 'lock', 'lock']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(row('Hero'));
    fireEvent.keyDown(row('Hero'), { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(row('Hero'));
  });

  it('moves down one column without changing the active layer, and falls back to the eye', () => {
    openStack([raster('Base'), raster('Hero', { hasMask: true })], 'Hero');
    focusRow('Hero');
    fireEvent.keyDown(row('Hero'), { key: 'ArrowRight' });
    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(within(row('Base')).getByRole('button', { name: /^Hide layer Base/ }));
    expect(store().activeLayerId).toBe('Hero');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect((document.activeElement as HTMLElement).dataset.layerCell).toBe('mask');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(within(row('Base')).getByRole('button', { name: /^Hide layer Base/ }));
  });
});

describe('renaming from the row', () => {
  it('Enter opens the name, Enter saves it and Esc cancels, each time back on the row', () => {
    openStack([raster('Base'), raster('Hero')], 'Hero');
    focusRow('Hero');
    fireEvent.keyDown(row('Hero'), { key: 'Enter' });
    const field = within(row('Hero')).getByRole('textbox', { name: 'Rename Hero' });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Shadow' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document?.layers.map((layer) => layer.name)).toEqual(['Base', 'Shadow']);

    fireEvent.keyDown(row('Shadow'), { key: 'Enter' });
    const again = within(row('Shadow')).getByRole('textbox', { name: 'Rename Shadow' });
    fireEvent.change(again, { target: { value: 'Nope' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(row('Shadow')).toBeTruthy();
  });

  it('ignores a held Enter', () => {
    openStack([raster('Base')], 'Base');
    fireEvent.keyDown(row('Base'), { key: 'Enter', repeat: true });
    expect(screen.queryByRole('textbox', { name: 'Rename Base' })).toBeNull();
  });
});

describe('choosing several layers', () => {
  it('Cmd/Ctrl+Arrow moves focus alone and Space adds the row it lands on', async () => {
    openStack([raster('Base'), raster('Middle'), raster('Hero')], 'Hero');
    focusRow('Hero');
    fireEvent.keyDown(row('Hero'), { key: 'ArrowDown', metaKey: true });
    await nextFrame();
    expect(document.activeElement).toBe(row('Middle'));
    fireEvent.keyDown(row('Middle'), { key: 'ArrowDown', metaKey: true });
    await nextFrame();
    expect(store().selectedLayerIds).toEqual(['Hero']);

    expect(fireEvent.keyDown(row('Base'), { key: ' ' })).toBe(false);
    expect(new Set(store().selectedLayerIds)).toEqual(new Set(['Hero', 'Base']));
    fireEvent.keyDown(row('Base'), { key: ' ', repeat: true });
    expect(store().selectedLayerIds).toHaveLength(2);
    fireEvent.keyDown(row('Base'), { key: ' ' });
    expect(store().selectedLayerIds).toEqual(['Hero']);
  });
});

it('Shift+F10 opens the row’s menu', async () => {
  openStack([raster('Base'), raster('Hero')], 'Hero');
  focusRow('Hero');
  expect(fireEvent.keyDown(row('Hero'), { key: 'F10', shiftKey: true })).toBe(false);
  expect(await screen.findByRole('menuitem', { name: /^Rename/ })).toBeTruthy();
});

describe('focus stays in the list', () => {
  it('lands on the next layer after Delete, and on New Layer when none is left', async () => {
    openStack([raster('Base'), raster('Hero')], 'Hero');
    for (const [name, landed] of [['Hero', () => row('Base')], ['Base', () => screen.getByRole('button', { name: 'New Layer' })]] as const) {
      focusRow(name);
      fireEvent.keyDown(row(name), { key: 'Delete' });
      fireEvent.click(await screen.findByRole('button', { name: 'Delete Layer' }));
      await waitFor(() => expect(document.activeElement).toBe(landed()));
    }
  });

  it('follows a new group, and returns to the layer when Undo removes that group', () => {
    openStack([raster('Base'), raster('Hero')], 'Hero');
    focusRow('Hero');
    act(() => store().groupActiveLayer());
    const made = store().document!.layers.find((layer) => layer.type === 'group')!;
    expect(document.activeElement).toBe(row(made.name));
    act(() => store().undo());
    expect(document.activeElement).toBe(row('Hero'));
  });

  it('never takes focus from the canvas', () => {
    openStack([raster('Base'), raster('Hero')], 'Hero');
    act(() => store().groupActiveLayer());
    expect(document.activeElement).toBe(document.body);
    focusRow('Hero');
    fireEvent.pointerDown(document.body);
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => store().undo());
    expect(document.activeElement).toBe(document.body);
  });
});

it('says where a layer went after an arrange key, and shows its row', () => {
  openStack([raster('Base'), raster('Middle'), raster('Hero')], 'Hero');
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  focusRow('Hero');
  act(() => store().moveActiveLayer(-1));
  expect(screen.getByText(/^Hero moved to 2 of 3\./)).toBeTruthy();
  expect(scroll.mock.instances.at(-1)).toBe(row('Hero'));
  act(() => store().moveActiveLayerToBoundary(-1));
  expect(screen.getByText(/^Hero moved to 3 of 3\./)).toBeTruthy();
});

it('describes what the eye, padlock and gray line show, and says nothing for an ordinary layer', () => {
  openStack([raster('Base'), raster('Hero', { visible: false, locked: true, opacity: 0.5 }), group('Set')], 'Base');
  expect(row('Base').getAttribute('aria-description')).toBeNull();
  expect(row('Hero').getAttribute('aria-description')).toBe('Hidden · Locked · 50%');
  expect(row('Set').getAttribute('aria-description')).toMatch(/^Group · 0 children/);
});

it('goes from the search box to the first match: Down moves there, Enter picks it', () => {
  openStack([raster('Base'), raster('Hero')], 'Hero');
  fireEvent.click(screen.getByRole('button', { name: 'Find layers' }));
  const search = screen.getByRole('searchbox', { name: 'Search layers' });
  fireEvent.change(search, { target: { value: 'bas' } });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(row('Base'));
  expect(store().activeLayerId).toBe('Hero');
  act(() => search.focus());
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(document.activeElement).toBe(row('Base'));
  expect(store().activeLayerId).toBe('Base');
});
