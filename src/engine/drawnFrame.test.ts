import { afterEach, describe, expect, it } from 'vitest';

import { setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';

import { drawnFrame } from './drawnFrame';
import { createAdjustmentNode } from './ops/registry';

const size = { height: 60, width: 100 };
const photo = createRasterLayer({ ...size, id: 'photo', name: 'Photo' });
const small = (more: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ height: 20, id: 'small', name: 'Small', offset: { x: 3, y: 20 }, width: 20 }), ...more });
const frame = (...layers: Layer[]) => drawnFrame(createDocument({ ...size, layers, name: 'Frame' }));
const blur = () => createAdjustmentNode('gaussian-blur');

afterEach(() => { setLayerPixelBoundsReader(null); });

describe('drawnFrame', () => {
  it('asks for no second drawing of a photo, whatever effect it has or lies over it', () => {
    const adjustment = createAdjustmentLayer({ ...size, effects: [blur()], id: 'blur', name: 'Blur' });
    expect(frame({ ...photo, effects: [blur(), createAdjustmentNode('twirl')] }, small(), adjustment)).toBeNull();
  });

  it('reaches as far as the shadow of a layer that lies inside, and ends where its artwork does without one', () => {
    expect(frame(photo, small())).toBeNull();
    expect(frame(photo, small({ styles: [{ ...createLayerStyle('drop-shadow'), enabled: false }] }))).toBeNull();
    const reached = frame(photo, small({ styles: [createLayerStyle('drop-shadow')] }))!;
    expect(reached.x).toBeLessThan(-5);
    expect(reached.artwork).toEqual({ h: 60, w: 100, x: 0, y: 0 });
  });

  it('goes by what the effect of a group or an adjustment does to what is under it', () => {
    const adjustment = createAdjustmentLayer({ ...size, effects: [blur()], id: 'blur', name: 'Blur' });
    expect(frame(small(), adjustment)!.x).toBeLessThan(0);
    expect(frame({ ...createGroupLayer({ ...size, id: 'group', name: 'Group' }), effects: [blur()] }, small({ parentId: 'group' }))!.x).toBeLessThan(0);
  });

  it('ends the effect of a pixel layer at its own frame', () => {
    setLayerPixelBoundsReader(({ id }) => (id === 'paint' ? { h: 10, w: 10, x: 30, y: 20 } : null));
    const paint = (x: number): Layer => ({ ...createRasterLayer({ ...size, id: 'paint', name: 'Paint' }), effects: [{ ...blur(), params: { stdDevX: 6, stdDevY: 6 } }], offset: { x, y: 0 } });
    expect(frame(paint(0))).toBeNull();
    const { h, w, x } = frame(paint(-29))!;
    expect(x).toBeLessThan(0);
    expect(x).toBeGreaterThanOrEqual(-30);
    expect([h, x + w]).toEqual([size.height, size.width]);
  });
});
