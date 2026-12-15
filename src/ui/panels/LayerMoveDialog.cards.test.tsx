// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { LayerMoveDialog } from './LayerMoveDialog';
import { LAYER_MOVE_COPY } from './layerMoveCopy';
import { captureLayerMoveOwner } from './layerMoveWorkflow';

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, activeLayerId: null, selectedLayerIds: [] });
});

it('shows the header tile and a diagram in each position card, keeping the radio inputs', () => {
  const layers = ['b', 'a'].map((id) => createRasterLayer({ height: 32, id, name: `Layer ${id}`, width: 32 }));
  useEditorStore.setState({
    activeEditTarget: { kind: 'layer', layerId: 'b' },
    activeLayerId: 'b',
    document: { ...createDocument({ height: 32, name: 'Stack', width: 32 }), activeLayerId: 'b', layers },
    selectedLayerIds: ['b'],
  });
  const owner = captureLayerMoveOwner();
  if (!owner) throw new Error('no owner');
  render(<TooltipProvider><LayerMoveDialog onClose={() => undefined} onMove={() => undefined} owner={owner} /></TooltipProvider>);

  expect(document.querySelector('[data-dialog-icon-tile]')).not.toBeNull();
  for (const name of [LAYER_MOVE_COPY.above, LAYER_MOVE_COPY.below, LAYER_MOVE_COPY.inside]) {
    const radio = screen.getByRole('radio', { name });
    expect(radio.closest('label')?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  }
});
