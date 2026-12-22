import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { shapePathFromRect } from '@/model/VectorContent';

import { alignedLayerOffset, anchoredLayerOffset } from './layerAlign';
import { contentPlacedOffset } from './layerContentPlacement';

const canvas = { x: 0, y: 0, w: 200, h: 100 };
const shape = { ...createRasterLayer({ id: 's', name: 'Shape', width: 200, height: 100 }), vector: { shapes: [{
  id: 's', path: shapePathFromRect('rect', { x: 10, y: 20, w: 40, h: 20 }, 4),
  fill: { color: '#000000', alpha: 1, enabled: true }, stroke: { color: '#000000', alpha: 1, width: 4, enabled: true },
}] } };

describe('contentPlacedOffset', () => {
  it('places a shape by its painted edge, stroke included, moving only the named axis', () => {
    expect(contentPlacedOffset(shape, alignedLayerOffset, canvas, 'left')).toEqual({ x: -8, y: 0 });
    expect(contentPlacedOffset(shape, anchoredLayerOffset, canvas, 'bottom-right')).toEqual({ x: 148, y: 58 });
  });

  it('gives a pixel layer exactly the rule it had', () => {
    const pixel = createRasterLayer({ id: 'p', name: 'Pixels', width: 31, height: 10, offset: { x: 3.5, y: 4 } });
    expect(contentPlacedOffset(pixel, alignedLayerOffset, canvas, 'horizontal-center')).toEqual(alignedLayerOffset(pixel, canvas, 'horizontal-center'));
  });
});
