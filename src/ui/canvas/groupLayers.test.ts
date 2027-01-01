import { afterEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { groupLayers } from './groupLayers';

const size = { height: 4, width: 4 };
const layer = (id: string, clipToBelow = false) => createRasterLayer({ ...size, clipToBelow, id, name: id });

/** Groups `chosen` while each layer that loses its clip moves the picture by `step`. */
function grouped(chosen: string[], step: number) {
  const store = useEditorStore.getState();
  const captureCompositeSample = vi.fn(() => {
    const { layers } = useEditorStore.getState().document!;
    return { data: new Uint8Array(4).fill(100 + step * layers.filter(({ id }) => clippingBaseForLayer(layers, id)).length), height: 1, width: 1 };
  });
  store.setResourceBridge({ captureCompositeSample } as unknown as LayerResourceBridge);
  store.setDocument(createDocument({ ...size, activeLayerId: chosen.at(-1)!, layers: [layer('base'), layer('clipped', true), layer('plain'), layer('top')], name: 'Mixed' }));
  store.setLayerSelection(chosen, chosen.at(-1)!);
  const notify = vi.fn();
  groupLayers(notify);
  expect(useEditorStore.getState().document!.layers.filter(({ type }) => type === 'group')).toHaveLength(1);
  return { looked: captureCompositeSample.mock.calls.length, notify };
}

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

it('says so, with Undo, when grouping a clipped layer with a plain one changes the photo', () => {
  const { notify } = grouped(['clipped', 'plain'], 40);
  expect(notify).toHaveBeenCalledTimes(1);
  const [message, tone, action] = notify.mock.calls[0]!;
  expect(message).toContain('The photo looks different');
  expect([tone, action.label]).toEqual(['success', 'Undo']);
});

it('says nothing when nobody can see the change, and does not look at it when nothing can change', () => {
  expect(grouped(['clipped', 'plain'], 14).notify).not.toHaveBeenCalled();
  expect(grouped(['clipped', 'plain'], 17).notify).toHaveBeenCalledTimes(1);
  const { looked, notify } = grouped(['plain', 'top'], 40);
  expect([looked, notify.mock.calls.length]).toEqual([0, 0]);
});
