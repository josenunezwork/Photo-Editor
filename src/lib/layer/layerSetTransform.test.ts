import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';

import { layerContentBounds } from './layerContentBounds';
import {
  evenScaleOf, frameAngle, frameCenter, frameSize, frameSizeMap, layerSetFrame, layerSetTarget, mapBetweenFrames, mappedFrame, mappedLayer,
  mappedLayerSet, mappedMaskLayer, mapPoint, mirrorMap, rememberLayerSetFrame, rotationMap, settledMaskLayer, translationMap, type FrameCorners,
} from './layerSetTransform';
import { layerDocumentCorners } from './layerTransform';

const layer = (id: string, x: number, y: number, w: number, h: number, more: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: w, height: h, offset: { x, y } }), ...more,
});
const box = (x: number, y: number, w: number, h: number): FrameCorners => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const closeTo = (actual: readonly { x: number; y: number }[], expected: readonly { x: number; y: number }[]) => actual.forEach((point, i) => {
  expect(point.x).toBeCloseTo(expected[i]!.x, 6);
  expect(point.y).toBeCloseTo(expected[i]!.y, 6);
});

describe('which layers take part', () => {
  const group = createGroupLayer({ id: 'g', name: 'g', width: 200, height: 200 });
  const layers = [
    layer('a', 10, 20, 40, 30, { parentId: 'g' }), layer('b', 90, 60, 20, 50, { parentId: 'g' }),
    layer('locked', 0, 0, 200, 200, { parentId: 'g', locked: true }), layer('hidden', 0, 0, 200, 200, { parentId: 'g', visible: false }),
    group, layer('c', 150, 150, 10, 10),
  ];
  const document = createDocument({ id: 'd', name: 'd', width: 200, height: 200, layers, activeLayerId: 'g' });

  it('takes a group’s layers, leaves the locked and hidden ones, and counts them', () => {
    const target = layerSetTarget(document, 'g', ['g'])!;
    expect(target.members.map(({ id }) => id)).toEqual(['a', 'b']);
    expect([target.locked, target.hidden]).toEqual([1, 1]);
    expect(layerSetFrame(target)).toEqual(box(10, 20, 100, 90));
  });

  it('joins several selected layers, counting a layer once when its group is selected too', () => {
    expect(layerSetTarget(document, 'c', ['c', 'g', 'a'])!.members.map(({ id }) => id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('leaves one layer to its own handles', () => {
    expect(layerSetTarget(document, 'c', ['c'])).toBeNull();
    expect(layerSetTarget(document, 'c', ['a', 'b'])).toBeNull();
  });

  it('has no frame when every layer is fixed', () => {
    const still = { ...document, layers: document.layers.map((entry) => ({ ...entry, locked: true })) };
    expect(layerSetFrame(layerSetTarget(still, 'g')!)).toBeNull();
  });
});

describe('where a layer lands', () => {
  it('scales the space between layers with the layers, and stays a plain size', () => {
    const map = mapBetweenFrames(box(0, 0, 100, 50), box(0, 0, 200, 100))!;
    expect(evenScaleOf(map)).toBe(2);
    expect(mappedLayer(layer('a', 10, 20, 30, 10), map)).toMatchObject({ offset: { x: 20, y: 40 }, size: { w: 60, h: 20 }, rotation: 0 });
    expect(mappedLayer(layer('a', 10, 20, 30, 10), map)!.quad).toBeUndefined();
  });

  it('keeps each layer’s own angle while the set turns', () => {
    const tilted = layer('a', 10, 20, 30, 10, { rotation: 0.3 });
    const map = rotationMap({ x: 50, y: 50 }, Math.PI / 2);
    const next = mappedLayer(tilted, map)!;
    expect(next.quad).toBeUndefined();
    expect(next.size).toEqual(tilted.size);
    expect(next.rotation).toBeCloseTo(0.3 + Math.PI / 2, 9);
    closeTo(layerDocumentCorners(next), layerDocumentCorners(tilted).map((corner) => mapPoint(map, corner)));
  });

  it('draws a turned layer in a one-way stretch through its corners, and drops them when the stretch is undone', () => {
    const tilted = layer('a', 10, 20, 30, 10, { rotation: 0.5 });
    const wide = mapBetweenFrames(box(0, 0, 100, 100), box(0, 0, 200, 100))!;
    const stretched = mappedLayer(tilted, wide)!;
    expect(stretched.quad).toBeDefined();
    closeTo(layerDocumentCorners(stretched), layerDocumentCorners(tilted).map((corner) => mapPoint(wide, corner)));
    const back = mappedLayer(stretched, mapBetweenFrames(box(0, 0, 200, 100), box(0, 0, 100, 100))!)!;
    expect(back.quad).toBeUndefined();
    expect(back.rotation).toBeCloseTo(0.5, 9);
    closeTo(layerDocumentCorners(back), layerDocumentCorners(tilted));
  });

  it('mirrors a paint layer’s place and angle when its pixels are mirrored too', () => {
    const next = mappedLayer(layer('a', 10, 20, 30, 10, { rotation: 0.3 }), mirrorMap({ x: 100, y: 0 }, 'horizontal'), 'horizontal')!;
    expect(next.quad).toBeUndefined();
    expect(next.offset.x).toBeCloseTo(160, 9);
    expect(next.offset.y).toBeCloseTo(20, 9);
    expect(next.rotation).toBeCloseTo(-0.3, 9);
  });

  it('mirrors text and shapes through their corners, and a second mirror returns a plain layer', () => {
    const map = mirrorMap({ x: 100, y: 0 }, 'horizontal');
    const start = layer('a', 10, 20, 30, 10);
    const once = mappedLayer(start, map)!;
    expect(once.quad!.corners[0]).toEqual({ x: 190, y: 20 });
    const twice = mappedLayer(once, map)!;
    expect(twice.quad).toBeUndefined();
    expect(twice).toMatchObject({ offset: start.offset, size: start.size, rotation: 0 });
  });

  it('turns a linked mask’s shift with the layer and holds an unlinked mask still', () => {
    const masked = layer('a', 10, 20, 30, 10, { hasMask: true, maskProperties: { offset: { x: 5, y: 0 } } });
    const turned = mappedLayer(masked, rotationMap({ x: 0, y: 0 }, Math.PI / 2))!.maskProperties!.offset!;
    expect(turned.x).toBeCloseTo(0, 9);
    expect(turned.y).toBeCloseTo(5, 9);
    expect(mappedLayer({ ...masked, maskLinked: false }, translationMap(7, -3))!.maskProperties!.offset).toEqual({ x: -2, y: 3 });
  });

  it('writes a group mask’s move as a move and anything else as a preview that settles to nothing', () => {
    const group = { ...createGroupLayer({ id: 'g', name: 'g', width: 200, height: 200 }), hasMask: true };
    expect(mappedMaskLayer(group, translationMap(4, 5))).toMatchObject({ offset: { x: 4, y: 5 } });
    const turned = mappedMaskLayer(group, rotationMap({ x: 0, y: 0 }, 0.4))!;
    expect(turned.quad).toBeDefined();
    expect(settledMaskLayer(turned)).toMatchObject({ offset: { x: 0, y: 0 }, rotation: 0, size: { w: 200, h: 200 } });
    expect(settledMaskLayer(turned).quad).toBeUndefined();
  });
});

describe('the frame', () => {
  it('stays turned with its layers until one of them changes', () => {
    const start = [layer('a', 0, 0, 20, 20), layer('b', 80, 30, 20, 20)];
    const target = (members: Layer[]) => ({ group: true, members, masks: [], areas: [], canvas: { width: 200, height: 200 }, locked: 0, hidden: 0 });
    const frame = layerSetFrame(target(start))!;
    const map = rotationMap(frameCenter(frame), 0.5);
    const next = [...mappedLayerSet(target(start), map)!.values()];
    rememberLayerSetFrame(next, mappedFrame(frame, map));
    expect(frameAngle(layerSetFrame(target(next))!)).toBeCloseTo(0.5, 9);
    expect(frameSize(layerSetFrame(target(next))!).w).toBeCloseTo(100, 9);
    // Undo brings back the earlier layer objects, and with them the upright frame.
    expect(layerSetFrame(target(start))).toEqual(frame);
    expect(frameAngle(layerSetFrame(target([{ ...next[0]! }, next[1]!]))!)).toBe(0);
  });

  it('flips back to exactly where it was, when a mirrored shape measures differently', () => {
    const shape: Layer = { ...layer('s', 0, 0, 200, 160), vector: { shapes: [{ id: 'rect', path: shapePathFromRect('rect', { x: 70.4, y: 20.7, w: 30.2, h: 40 }), fill: createVectorFill({ color: '#2020dc' }), stroke: createVectorStroke({ enabled: false }) }] } };
    const target = (members: Layer[]) => ({ group: true, members, masks: [], areas: [], canvas: { width: 200, height: 200 }, locked: 0, hidden: 0 });
    let members = [shape];
    const start = layerSetFrame(target(members))!;
    for (let flip = 0; flip < 2; flip += 1) {
      const frame = layerSetFrame(target(members))!;
      expect(frame).toEqual(start);
      const map = mirrorMap(frameCenter(frame), 'horizontal');
      members = [...mappedLayerSet(target(members), map)!.values()];
      rememberLayerSetFrame(members, mappedFrame(frame, map, 'horizontal'), true);
    }
    expect(members[0]!.offset).toEqual({ x: 0, y: 0 });
    expect(members[0]!.quad).toBeUndefined();
  });

  it('does not drift over a full circle of small turns', () => {
    const start = [layer('a', 0, 0, 20, 20), layer('b', 83, 31, 41, 27)];
    let members = start;
    const center = { x: 62, y: 29 };
    for (let step = 0; step < 360; step += 1) members = members.map((member) => mappedLayer(member, rotationMap(center, Math.PI / 180))!);
    members.forEach((member, index) => layerDocumentCorners(member).forEach((corner, at) => {
      const was = layerDocumentCorners(start[index]!)[at]!;
      expect(Math.hypot(corner.x - was.x, corner.y - was.y)).toBeLessThan(1e-4);
    }));
  });

  it('sizes along its own sides from its top-left corner', () => {
    const turned = mappedFrame(box(0, 0, 100, 50), rotationMap({ x: 0, y: 0 }, 0.5));
    const next = mappedFrame(turned, frameSizeMap(turned, 200, 50)!);
    expect(next[0].x).toBeCloseTo(turned[0].x, 9);
    expect(frameSize(next).w).toBeCloseTo(200, 6);
    expect(frameSize(next).h).toBeCloseTo(50, 6);
  });

  it('sizes around its middle for the Free Transform row', () => {
    const turned = mappedFrame(box(10, 20, 100, 50), rotationMap({ x: 0, y: 0 }, 0.5));
    const next = mappedFrame(turned, frameSizeMap(turned, 200, 100, 'middle')!);
    expect(frameCenter(next).x).toBeCloseTo(frameCenter(turned).x, 6);
    expect(frameCenter(next).y).toBeCloseTo(frameCenter(turned).y, 6);
    expect(frameSize(next).w).toBeCloseTo(200, 6);
  });

  it('covers the same layers after a move', () => {
    const moved = mappedLayer(layer('a', 1, 2, 3, 4), translationMap(10, 20))!;
    expect(layerContentBounds(moved)).toEqual({ x: 11, y: 22, w: 3, h: 4 });
  });
});
