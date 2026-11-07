import { describe, it, expect } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import { equalLayers } from './equality';

describe('native archive structural comparison', () => {
  it('accepts reordered object keys after normal import identity remapping', () => {
    const layer = createRasterLayer({ id: 'a', name: 'Marker', width: 10, height: 10 });
    layer.vector = { shapes: [{ id: 'shape', path: { subpaths: [{ closed: false, anchors: [{ x: 1, y: 2 }, { x: 4, y: 5 }] }] },
      fill: { color: '#262626', alpha: 1, enabled: false }, stroke: { color: '#262626', alpha: 1, enabled: true, width: 3 } }] };
    const imported = JSON.parse(JSON.stringify(layer, (_key, value: unknown) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).reverse());
      return value;
    }));
    imported.id = 'runtime-b';
    expect(equalLayers([imported], [layer])).toBe(true);
    imported.vector.shapes[0].path.subpaths[0].anchors[1].x += 6;
    expect(equalLayers([imported], [layer])).toBe(false);
    imported.vector.shapes[0].path.subpaths[0].anchors.reverse();
    expect(equalLayers([imported], [layer])).toBe(false);
  });
});
