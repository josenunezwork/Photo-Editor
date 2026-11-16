import { expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { maskCompositeGeometry, maskGeometry, normalizeMaskProperties } from './maskProperties';
import { moveTargetOffsets, updateMovedLayerOffsets } from '@/ui/canvas/hooks/gestureGeometry';

it('normalizes partial native mask metadata without requiring a position', () => {
  expect(normalizeMaskProperties({ inverted: true })).toEqual({ inverted: true, density: 1, feather: 0 });
  expect(normalizeMaskProperties({ feather: -4, density: 2, offset: { x: NaN, y: 4 } })).toEqual({ inverted: false, density: 1, feather: 0, offset: { x: 0, y: 4 } });
});
it('keeps mask placement separate from the pixels and maps non-raster coverage to the document grid', () => {
  const layer = createRasterLayer({ name: 'Pixels', width: 4, height: 4, offset: { x: 2, y: 3 } });
  layer.maskProperties = { offset: { x: 5, y: -1 } };
  expect(maskGeometry(layer).offset).toEqual({ x: 7, y: 2 }); expect(layer.offset).toEqual({ x: 2, y: 3 });
  expect(maskCompositeGeometry(layer)).toBe(layer);
  const group = createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 4 });
  group.hasMask = true; group.maskLinked = false;
  const child = { ...layer, parentId: group.id };
  const document = createDocument({ name: 'Group mask', width: 4, height: 4, layers: [group, child], activeLayerId: group.id });
  const moved = updateMovedLayerOffsets(document, moveTargetOffsets(document, group, group.id), 2, 1, group.id);
  expect(moved.layers[1]).toBe(child);
  expect(maskGeometry(moved.layers[0]!).offset).toEqual({ x: 2, y: 1 });
  expect(maskCompositeGeometry(moved.layers[0]!).offset).toEqual({ x: 0, y: 0 });
});
