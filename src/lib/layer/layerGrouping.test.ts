import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { planLayerGrouping, projectLayerGrouping } from './layerGrouping';

const size = { height: 4, width: 4 };
const layer = (id: string, clipToBelow = false): Layer => createRasterLayer({ ...size, clipToBelow, id, name: id });

function grouped(layers: Layer[], chosen: string[]): Layer[] {
  const document = createDocument({ ...size, activeLayerId: chosen.at(-1)!, layers, name: 'Clipped' });
  return projectLayerGrouping(document, planLayerGrouping(document, chosen)!, createGroupLayer({ ...size, id: 'group', name: 'Group' })).layers;
}

describe('projectLayerGrouping', () => {
  it('gives the group the clip its layers share, so they still show only on their base', () => {
    const after = grouped([layer('base'), layer('a', true), layer('b', true), layer('c', true)], ['a', 'b']);
    expect(after.map(({ id }) => id)).toEqual(['base', 'group', 'a', 'b', 'c']);
    expect(['group', 'a', 'b', 'c'].map((id) => clippingBaseForLayer(after, id)?.id)).toEqual(['base', undefined, undefined, 'base']);
  });

  it('leaves the group unclipped when a layer in it is not clipped, or when the base comes along', () => {
    const mixed = grouped([layer('base'), layer('a', true), layer('b')], ['a', 'b']);
    expect(mixed.find(({ id }) => id === 'group')?.clipToBelow).toBe(false);
    const whole = grouped([layer('base'), layer('a', true), layer('b', true)], ['base', 'a', 'b']);
    expect(['group', 'a', 'b'].map((id) => clippingBaseForLayer(whole, id)?.id)).toEqual([undefined, 'base', 'base']);
  });
});
