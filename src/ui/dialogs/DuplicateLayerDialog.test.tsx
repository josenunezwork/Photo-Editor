// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { LayerDuplicateLoadBoundary } from '@/ui/layout/menuBar/LayerDuplicateLoadBoundary';
import { useLayerDuplicateWorkflow } from '@/ui/layout/menuBar/useLayerDuplicateWorkflow';
import { TooltipProvider } from '@/ui/primitives';

import { DuplicateLayerDialog } from './DuplicateLayerDialog';
import { LAYER_DUPLICATE_COPY as COPY } from './layerDuplicateCopy';

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ showToast: vi.fn() }) }));

beforeEach(() => {
  useEditorStore.setState({ hubOpen: false, resourceBridge: null });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('DuplicateLayerDialog', () => {
  it('renders a DialogIconTile header, layer subtitle, borderless Name field, and DialogDetails disclosure in the workflow host', () => {
    const source = createRasterLayer({ name: 'Product', width: 8, height: 8 });
    const document = createDocument({
      activeLayerId: source.id,
      height: 8,
      layers: [source],
      name: 'Scene',
      width: 8,
    });
    useEditorStore.getState().setDocument(document);

    const { result } = renderHook(useLayerDuplicateWorkflow);
    act(() => result.current.begin({ options: true }));

    render(
      <TooltipProvider>
        <LayerDuplicateLoadBoundary workflow={result.current}>
          <DuplicateLayerDialog workflow={result.current} />
        </LayerDuplicateLoadBoundary>
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain('Product · Raster layer');

    const input = screen.getByRole('textbox', { name: COPY.name }) as HTMLInputElement;
    expect(input.value).toBe('Product copy');
    expect(input.className).toContain('bg-control-fill');
    expect(input.className).not.toContain('bg-input');

    const details = dialog.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.className).not.toContain('bg-input');
    expect(details!.className).not.toContain('border-border');
    expect(details!.querySelector('summary')?.textContent).toBe(COPY.inspect);
    expect(details!.querySelector('summary svg')).not.toBeNull();
  });

  it('renders a DialogIconTile header, layer subtitle, and borderless Name field in the standalone variant', () => {
    const source = createRasterLayer({ name: 'Backdrop', width: 8, height: 8 });
    render(
      <TooltipProvider>
        <DuplicateLayerDialog
          name="Backdrop copy"
          onNameChange={vi.fn()}
          onOpenChange={vi.fn()}
          onSubmit={vi.fn()}
          open
          sourceLayer={source}
        />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain('Backdrop · Raster layer');

    const input = screen.getByRole('textbox', { name: COPY.name });
    expect(input.className).toContain('bg-control-fill');
    expect(input.className).not.toContain('bg-input');
  });
});
