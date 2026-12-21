// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

function renderPanel(selected: readonly string[]) {
  const layers = ['Sky', 'Skyline', 'Ground'].map((name) =>
    createRasterLayer({ height: 16, id: 'layer-' + name.toLowerCase(), name, width: 16 }));
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: layers[2].id },
    activeLayerId: layers[2].id,
    document: { ...createDocument({ height: 16, name: 'Find', width: 16 }), activeLayerId: layers[2].id, layers },
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: [...selected],
    showPanels: true,
    zenMode: false,
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider delayDuration={0}>
        <LayersPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.change(screen.getByRole('searchbox', { name: /layer/i }), { target: { value: 'sky' } });
}

beforeEach(() => {
  // jsdom has no layout; the selection workspace only acts on a host it can see.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Find Layers: Select matches and Add matches', () => {
  it('Select matches replaces the selection with the matching layers', () => {
    renderPanel(['layer-ground']);
    fireEvent.click(screen.getByRole('button', { name: 'Select matches' }));
    expect([...useEditorStore.getState().selectedLayerIds].sort()).toEqual(['layer-sky', 'layer-skyline']);
  });

  it('Add matches keeps the current selection and adds the matches', () => {
    renderPanel(['layer-ground']);
    fireEvent.click(screen.getByRole('button', { name: 'Add matches' }));
    expect([...useEditorStore.getState().selectedLayerIds].sort()).toEqual(['layer-ground', 'layer-sky', 'layer-skyline']);
  });

  it('both buttons are quiet kit controls without a border', () => {
    renderPanel(['layer-ground']);
    for (const name of ['Select matches', 'Add matches']) {
      const cls = screen.getByRole('button', { name }).className;
      expect(cls).toContain('bg-button-fill');
      expect(cls).not.toContain('border');
    }
  });
});

describe('Find Layers: a match is marked by its name colour, not a second accent wash', () => {
  it('an unselected match has no accent wash; its name is accent coloured', () => {
    renderPanel(['layer-ground']);
    const sky = screen.getByRole('row', { name: /^Sky(\b|$)/ });
    expect(sky.className).not.toContain('bg-accent-surface');
    expect(screen.getByRole('button', { name: 'Sky' }).className).toContain('text-accent-hover');
  });
});
