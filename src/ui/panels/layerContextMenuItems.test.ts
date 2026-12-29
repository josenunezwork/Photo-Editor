import { expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { layerContextMenuItems, type LayerContextMenuItem } from './layerContextMenuItems';

it('refuses a row that would do nothing, as the menu bar does', () => {
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 40, height: 30 });
  const blank = createBlankDocument(40, 30, 'Photo');
  const reason = (layer: Layer, hasSelection: boolean, action: string) => {
    const document: Document = { ...blank, layers: [layer], activeLayerId: layer.id };
    const every = (items: LayerContextMenuItem[]): LayerContextMenuItem[] => items.flatMap((item) => [item, ...every(item.children ?? [])]);
    const row = every(layerContextMenuItems(document, layer, hasSelection, true, 1, false)).find((item) => item.action === action)!;
    return row.disabled ? row.disabledReason : null;
  };
  const shape: Layer = { ...photo, vector: { shapes: [] } }, masked: Layer = { ...photo, hasMask: true };
  expect(reason(shape, true, 'crop-layer-selection')).toMatch(/rasterize first/);
  for (const action of ['mask-select-subtract', 'mask-select-intersect']) {
    expect(reason(masked, false, action)).toMatch(/selection first/);
    expect(reason(masked, true, action)).toBeNull();
  }
  expect(reason(masked, false, 'mask-select-replace')).toBeNull();
});
