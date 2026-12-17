import { describe, expect, it } from 'vitest';

import { layersMatchComposite } from './tiffLayers';

type Doc = Parameters<typeof layersMatchComposite>[0];

const base = { blendMode: 'normal', hasMask: false, clipToBelow: false, effects: [], styles: [], quad: null, rotation: 0, blendIf: null, opacity: 1, offset: { x: 0, y: 0 }, size: { w: 1, h: 1 } };

function stack(groupCount: number, parentOfLeaf: string | null | 'missing'): Doc {
  const layers: unknown[] = [];
  for (let i = 0; i < groupCount; i += 1) {
    layers.push({ ...base, id: `g${i}`, type: 'group', blendMode: 'pass-through', visible: true, parentId: i === 0 ? null : `g${i - 1}` });
  }
  const parentId = parentOfLeaf === 'missing' ? 'nope' : parentOfLeaf === null && groupCount > 0 ? `g${groupCount - 1}` : parentOfLeaf;
  layers.push({ ...base, id: 'leaf', type: 'raster', visible: true, parentId });
  // The leaf is green; the first image is empty, so a visible leaf must make the match fail.
  return { document: { layers }, layerAssets: { leaf: { width: 1, height: 1, data: new Uint8Array([0, 255, 0, 255]) } } } as unknown as Doc;
}

const red = { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) };

describe('layersMatchComposite ancestor walk limits', () => {
  it.each([10, 200, 300])('a visible green layer in %i nested groups does not match an empty image', (depth) => {
    expect(layersMatchComposite(stack(depth, null), red)).toBe(false);
  });
  it('an unknown parentId is a doubt, not a hidden layer', () => {
    expect(layersMatchComposite(stack(0, 'missing'), red)).toBe(false);
  });
});
