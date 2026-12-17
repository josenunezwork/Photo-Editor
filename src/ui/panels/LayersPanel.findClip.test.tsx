// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const SCROLLS = /(^|\s)overflow(-y)?-(auto|scroll)(\s|$)/;

function renderPanel() {
  const layer = createRasterLayer({ height: 16, id: 'layer-a', name: 'Sky', width: 16 });
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: layer.id },
    activeLayerId: layer.id,
    document: { ...createDocument({ height: 16, name: 'Clip', width: 16 }), activeLayerId: layer.id, layers: [layer] },
    hubOpen: false,
    layerThumbnails: {},
    selectedLayerIds: [layer.id],
    showPanels: true,
    zenMode: false,
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider delayDuration={0}><LayersPanel /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

afterEach(cleanup);

describe('Find Layers popover and Layer Tools reach', () => {
  it('has one scroll container for the Find area: the panel body, never the popover itself', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    const panel = screen.getByTestId('drive-layers-panel');
    const surface = panel.querySelector<HTMLElement>('[data-layer-find-surface="true"]')!;
    expect(surface).not.toBeNull();
    expect(panel.className).toMatch(SCROLLS);
    expect(surface.className).not.toMatch(SCROLLS);
    expect(surface.className).not.toMatch(/max-h-/);
    expect(surface.querySelector('[data-layer-tools="true"]')).not.toBeNull();
    const nested = [surface, ...surface.querySelectorAll<HTMLElement>('*')].filter((el) => SCROLLS.test(el.getAttribute('class') ?? ''));
    expect(nested).toEqual([]);
  });

  it('does not make the panel itself a scroller while Find is closed', () => {
    renderPanel();
    expect(screen.getByTestId('drive-layers-panel').className).not.toMatch(SCROLLS);
  });
});
