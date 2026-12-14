import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';

import { alignedLayerOffset, anchoredLayerOffset, centeredLayerOffset, croppedLayerRect, croppedLayerRefusal } from './layerAlign';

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

describe('crop layer refuses rotated and perspective layers', () => {
  const CANVAS = { x: 0, y: 0, w: 200, h: 200 };

  it('refuses a rotated layer instead of keeping the wrong half', () => {
    const rotated = createRasterLayer({ name: 'Turned', width: 100, height: 100, offset: { x: -50, y: 0 }, rotation: Math.PI / 2 });
    expect(croppedLayerRect(rotated, CANVAS)).toBeNull();
    expect(croppedLayerRefusal(rotated)).toBe('Crop Layer works on unrotated layers. Reset the rotation first.');
  });

  it('refuses a layer with a perspective quad', () => {
    const base = createRasterLayer({ name: 'Bent', width: 100, height: 100, offset: { x: -50, y: 0 } });
    const quad = { corners: [{ x: -50, y: 0 }, { x: 60, y: 10 }, { x: 50, y: 100 }, { x: -40, y: 90 }] } as NonNullable<typeof base.quad>;
    const bent = { ...base, quad };
    expect(croppedLayerRect(bent, CANVAS)).toBeNull();
    expect(croppedLayerRefusal(bent)).not.toBeNull();
  });

  it('crops an axis-aligned layer exactly as before', () => {
    const flat = createRasterLayer({ name: 'Flat', width: 100, height: 100, offset: { x: -50, y: 0 }, rotation: 1e-12 });
    expect(croppedLayerRefusal(flat)).toBeNull();
    expect(croppedLayerRect(flat, CANVAS)).toEqual({
      offset: { x: 0, y: 0 },
      size: { w: 50, h: 100 },
      sourceSize: { w: 50, h: 100 },
      sourceRect: { x: 50, y: 0, w: 50, h: 100 },
    });
  });
});
