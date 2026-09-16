import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { createLayerPlacementSlice } from './layerPlacementSlice';

function placementDocument(): Document {
  const layer = createRasterLayer({ id: 'active', name: 'Raster', width: 40, height: 30 });

  return createDocument({ name: 'Placement', width: 100, height: 80, layers: [layer], activeLayerId: 'active' });
}

describe('layerPlacementSlice', () => {
  it('commits nothing at all for an unusable offset or rotation, before any document is read', () => {
    // These guards sit ahead of the commit, not inside the document map, so a rejected value costs
    // no history entry and no revision bump. NaN arrives here from a cleared numeric field.
    const commitDocumentChange = vi.fn();
    const document = placementDocument();
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: Number.NaN, y: 4 });
    slice.setLayerOffset('active', { x: 4, y: Number.POSITIVE_INFINITY });
    slice.rotateLayerByDegrees('active', Number.NaN);
    slice.rotateLayerByDegrees('active', 1e-9);
    slice.setLayerRotation('active', Number.NaN);

    expect(commitDocumentChange).not.toHaveBeenCalled();
  });

  it('rounds a fractional offset once, on the way in, rather than per document map', () => {
    let document = placementDocument();
    const commitDocumentChange = (label: string, buildNext: (current: Document) => Document) => {
      document = buildNext(document);
      expect(label).toBe('Move layer');
    };
    const slice = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    slice.setLayerOffset('active', { x: 12.6, y: -3.2 });

    expect(document.layers[0]?.offset).toEqual({ x: 13, y: -3 });
  });

  it('reads the document through the get port before fitting, and stays silent without one', () => {
    // fitLayerToBounds and fillLayerToBounds are the only placement actions that read `get`: they
    // compute the fitted rect outside the command so an already-fitted layer costs no history.
    const commitDocumentChange = vi.fn();
    const empty = createLayerPlacementSlice({ get: () => ({ document: null }), commitDocumentChange });

    empty.fitLayerToBounds('active');
    empty.fillLayerToBounds('active');

    expect(commitDocumentChange).not.toHaveBeenCalled();

    const document = placementDocument();
    const present = createLayerPlacementSlice({ get: () => ({ document }), commitDocumentChange });

    present.fitLayerToBounds('active');

    expect(commitDocumentChange).toHaveBeenCalledWith('Fit layer to canvas', expect.any(Function));
  });
});
