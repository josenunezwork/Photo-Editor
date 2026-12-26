import { expect, it } from 'vitest';

import { layerContentBounds, type ContentBox } from '@/lib/layer/layerContentBounds';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';

import { besideOriginals } from './badgeCopies';

const W = 1000, H = 600, SIDE = 100;

function badge(id: string, { x, y }: Point): Layer[] {
  const inside = { parentId: id };
  const vector = { shapes: [{ id: 'circle', path: shapePathFromRect('ellipse', { x, y, w: SIDE, h: SIDE }), fill: createVectorFill(), stroke: createVectorStroke() }] };
  return [
    { ...createRasterLayer({ id: `${id}-shape`, name: 'Circle', width: W, height: H }), ...inside, vector },
    { ...createRasterLayer({ id: `${id}-text`, name: '1', width: W, height: H }), ...inside, text: { ...createTextContent(W, H), content: '1' } },
    createGroupLayer({ id, name: id, width: W, height: H }),
  ];
}

const boxOf = (document: Document, id: string): ContentBox => layerContentBounds(document.layers.find((layer) => layer.id === `${id}-shape`)!);
const apart = (a: ContentBox, b: ContentBox) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;

it.each([
  ['far apart', [{ x: 20, y: 20 }, { x: 700, y: 440 }, { x: 420, y: 200 }]],
  ['at two edges, where no one way is free for all', [{ x: 10, y: 10 }, { x: 890, y: 490 }, { x: 420, y: 200 }]],
  ['in a close row', [{ x: 20, y: 20 }, { x: 140, y: 20 }, { x: 260, y: 20 }]],
])('puts copies of badges %s beside them, each clear of all others and in the photo', (_, places) => {
  const names = places.map((_place, index) => `badge-${index}`);
  const copyIds = new Map(names.flatMap((name) => ['', '-shape', '-text'].map((part) => [name + part, `copy-of-${name}${part}`] as const)));
  const layers = names.flatMap((name, index) => [...badge(name, places[index]!), ...badge(`copy-of-${name}`, places[index]!)]);
  const placed = besideOriginals(createDocument({ id: 'd', name: 'D', width: W, height: H, layers }), copyIds);

  const copies = names.map((name) => boxOf(placed, `copy-of-${name}`)), all = [...names.map((name) => boxOf(placed, name)), ...copies];
  for (const copy of copies) {
    expect(all.filter((other) => other !== copy && !apart(copy, other))).toEqual([]);
    expect(copy.x >= 0 && copy.y >= 0 && copy.x + copy.w <= W && copy.y + copy.h <= H).toBe(true);
  }
});
