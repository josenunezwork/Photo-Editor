// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const nameRenders: string[] = [];
const panelRenders = { count: 0 };

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
// Every layer row renders its name through LayerName once per row render.
// The panel renders its opacity control once per panel render.
vi.mock('./LayerOpacityControl', () => ({
  LayerOpacityControl: () => { panelRenders.count += 1; return null; },
}));
vi.mock('@/ui/primitives/LayerName', () => ({
  LayerName: ({ name }: { name: string }) => { nameRenders.push(name); return <span>{name}</span>; },
}));

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

function openStack(count: number) {
  const layers = Array.from({ length: count }, (_, index) => createRasterLayer({
    height: 64, id: 'layer-' + index.toString(), name: 'Layer ' + index.toString(), width: 64,
  }));
  const document = { ...createDocument({ height: 64, name: 'Stack', width: 64 }), activeLayerId: 'layer-0', layers };
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'layer-0' },
    activeLayerId: 'layer-0',
    document,
    layerThumbnails: {},
    selectedLayerIds: ['layer-0'],
  });
  render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
  nameRenders.length = 0;
  panelRenders.count = 0;
}

const row = (name: string) => screen.getByRole('row', { name });

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  nameRenders.length = 0;
});

afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().opacityDraft;
  if (draft) useEditorStore.getState().cancelLayerOpacityChange(draft.token);
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
  vi.restoreAllMocks();
});

it.each([3, 60])('selecting a layer re-renders the row that lost the selection and the one that gained it (%i layers)', (count) => {
  openStack(count);

  fireEvent.click(row('Layer 2'));

  expect(nameRenders.sort()).toEqual(['Layer 0', 'Layer 2']);
  expect(row('Layer 2').getAttribute('aria-selected')).toBe('true');
  expect(row('Layer 0').getAttribute('aria-selected')).toBe('false');
});

it.each([3, 60])('hiding a layer re-renders that row only, and its eye flips (%i layers)', (count) => {
  openStack(count);

  fireEvent.click(screen.getByRole('button', { name: /^Hide layer Layer 1\./ }));

  expect(nameRenders).toEqual(['Layer 1']);
  expect(screen.getByRole('button', { name: /^Show layer Layer 1\./ })).toBeTruthy();
});

it.each([3, 60])('an opacity drag re-renders the dragged row only, and the panel once on release (%i layers)', (count) => {
  openStack(count);
  const store = () => useEditorStore.getState();
  let token!: Parameters<ReturnType<typeof store>['previewLayerOpacity']>[0];
  act(() => {
    const begun = store().beginLayerOpacityChange('layer-0');
    if (begun.status !== 'started') throw new Error('Expected draft');
    token = begun.token;
  });
  nameRenders.length = 0;
  panelRenders.count = 0;

  for (const value of [0.8, 0.6, 0.4]) act(() => { store().previewLayerOpacity(token, value); });
  expect(nameRenders).toEqual(['Layer 0', 'Layer 0', 'Layer 0']);
  expect(panelRenders.count).toBe(0);
  expect(row('Layer 0').textContent).toContain('40%');

  act(() => { store().commitLayerOpacityChange(token); });
  expect(panelRenders.count).toBeGreaterThan(0);
  expect(row('Layer 0').textContent).toContain('40%');
  expect(row('Layer 1').textContent).not.toContain('40%');
});

it('a rename and a new thumbnail reach their own row, and no other row', () => {
  openStack(3);

  act(() => { useEditorStore.getState().setLayerName('layer-1', 'Renamed'); });
  expect(nameRenders).toEqual(['Renamed']);
  expect(row('Renamed')).toBeTruthy();

  nameRenders.length = 0;
  act(() => { useEditorStore.setState({ layerThumbnails: { 'layer-0': { layer: 'data:image/png;base64,AAAA' } } }); });
  expect(nameRenders).toEqual(['Layer 0']);
  expect(row('Layer 0').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');

  // The same thumbnails again under a new record: no row re-renders.
  nameRenders.length = 0;
  act(() => { useEditorStore.setState({ layerThumbnails: { 'layer-0': { layer: 'data:image/png;base64,AAAA' } } }); });
  expect(nameRenders).toEqual([]);
});

it('a multi-selection relabels the selected rows\' eyes as a batch, and only those rows', () => {
  openStack(3);

  fireEvent.click(row('Layer 1'), { metaKey: true });

  expect(nameRenders.sort()).toEqual(['Layer 0', 'Layer 1']);
  expect(screen.getAllByRole('button', { name: 'Hide 2 selected layers' })).toHaveLength(2);
});

it('typing a new name re-renders neither the panel nor any row, and Enter commits the typed name', () => {
  openStack(3);
  fireEvent.click(screen.getByRole('button', { name: 'Rename Layer 1' }));
  const field = screen.getByRole('textbox', { name: 'Rename Layer 1' });
  nameRenders.length = 0;
  panelRenders.count = 0;

  for (const value of ['N', 'Ne', 'New']) fireEvent.change(field, { target: { value } });

  expect(panelRenders.count).toBe(0);
  expect(nameRenders).toEqual([]);
  expect((field as HTMLInputElement).value).toBe('New');

  fireEvent.keyDown(field, { key: 'Enter' });
  expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === 'layer-1')?.name).toBe('New');
  expect(row('New')).toBeTruthy();
});
