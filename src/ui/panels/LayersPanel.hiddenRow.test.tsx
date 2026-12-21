// @vitest-environment jsdom
/**
 * A hidden layer must read as off at a glance: its thumbnail button and name cell drop to half strength while the
 * eye button keeps full strength. A visible row carries no opacity class. Rendered, since the class is conditional.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

describe('hidden layer row', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const layers = [
      createRasterLayer({ height: 32, id: 'a', name: 'Shown', width: 32 }),
      { ...createRasterLayer({ height: 32, id: 'b', name: 'Hidden', width: 32 }), visible: false },
    ];
    const doc = { ...createDocument({ height: 32, name: 'Rows', width: 32 }), activeLayerId: 'a', layers };
    useEditorStore.setState({
      activeEditTarget: { kind: 'layer', layerId: 'a' },
      activeLayerId: 'a',
      document: doc,
      layerThumbnails: {},
      selectedLayerIds: ['a'],
    });
    render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
  });

  afterEach(() => {
    cleanup();
    useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [], layerThumbnails: {} });
    vi.restoreAllMocks();
  });

  const cells = (name: string) => [...screen.getByRole('row', { name }).querySelectorAll(':scope > [role="gridcell"]')];
  const dimmed = (element: Element | null | undefined) => element?.classList.contains('opacity-50') ?? false;

  it('dims the thumbnail button and the name cell of a hidden row, not its eye', () => {
    const [eyeCell, thumbCell, nameCell] = cells('Hidden');
    expect(dimmed(thumbCell.querySelector('button'))).toBe(true);
    expect(dimmed(nameCell)).toBe(true);
    expect(dimmed(eyeCell.querySelector('button'))).toBe(false);
    expect(dimmed(eyeCell)).toBe(false);
  });

  it('leaves a visible row at full strength', () => {
    const [eyeCell, thumbCell, nameCell] = cells('Shown');
    expect(dimmed(thumbCell.querySelector('button'))).toBe(false);
    expect(dimmed(nameCell)).toBe(false);
    expect(dimmed(eyeCell.querySelector('button'))).toBe(false);
  });
});
