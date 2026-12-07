import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';

import { alignedLayerOffset, anchoredLayerOffset, centeredLayerOffset } from './layerAlign';

const BOUNDS = { x: 0, y: 0, w: 100, h: 100 };

describe('placement keeps the axis it does not name', () => {
  const layer = createRasterLayer({ name: 'Box', width: 20, height: 20, offset: { x: 7.5, y: 10.5 } });

  it('align left leaves a fractional y offset alone', () => {
    expect(alignedLayerOffset(layer, BOUNDS, 'left')).toEqual({ x: 0, y: 10.5 });
  });

  it('align top leaves a fractional x offset alone', () => {
    expect(alignedLayerOffset(layer, BOUNDS, 'top')).toEqual({ x: 7.5, y: 0 });
  });

  it('center and anchor still round both axes they place', () => {
    expect(centeredLayerOffset(layer, BOUNDS)).toEqual({ x: 40, y: 40 });
    expect(anchoredLayerOffset(layer, BOUNDS, 'top-center')).toEqual({ x: 40, y: 0 });
  });
});
