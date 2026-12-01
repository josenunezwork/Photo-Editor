import { describe, expect, it } from 'vitest';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { createCompatibleRegionTileDiffCommandParts } from './regionTileHistory';
import { healStrokeTileRects, HealStrokeSpacing, HealStrokeTiles } from './healStroke';

function tile(value: number, x = 0): RawTextureTileSnapshot {
  return { x, y: 0, width: 1, height: 1, glY: 0, role: 'resource-color', storage: 'rgba16f-float32', data: new Float32Array([value, value / 7, 0, 1]) };
}

describe('healing stroke', () => {
  it('captures a small, stable grid around overlapping dabs, including a clipped edge tile', () => {
    const first = healStrokeTileRects({ x: 202, y: 262, w: 61, h: 61 }, 270, 330);
    const second = healStrokeTileRects({ x: 209, y: 262, w: 61, h: 61 }, 270, 330);
    expect(first).toEqual(second);
    expect(first).toEqual([
      { x: 192, y: 256, width: 64, height: 64 },
      { x: 256, y: 256, width: 14, height: 64 },
      { x: 192, y: 320, width: 64, height: 10 },
      { x: 256, y: 320, width: 14, height: 10 },
    ]);
  });

  it('spaces overlapping dabs independently of event rate and carries distance around corners', () => {
    const sparse: { x: number; y: number }[] = [];
    const dense: { x: number; y: number }[] = [];
    const a = new HealStrokeSpacing({ x: 0, y: 0 }, 20);
    const b = new HealStrokeSpacing({ x: 0, y: 0 }, 20);
    a.extend({ x: 30, y: 0 }, (p) => sparse.push(p));
    for (let x = 1; x <= 30; x++) b.extend({ x, y: 0 }, (p) => dense.push(p));
    expect(sparse).toEqual(dense);
    expect(sparse.map((p) => p.x)).toEqual([4, 8, 12, 16, 20, 24, 28]);
    a.extend({ x: 30, y: 6 }, (p) => sparse.push(p));
    expect(sparse.slice(-2)).toEqual([{ x: 30, y: 2 }, { x: 30, y: 6 }]);
    a.extend({ x: 30, y: 6 }, () => { throw new Error('Stationary pointer produced a dab.'); });
  });

  it('retains one command for overlapping dabs, with exact float bytes for Undo and Redo', () => {
    const tiles = new HealStrokeTiles();
    const original = tile(0.1234567);
    const first = tile(0.4);
    const last = tile(0.8);
    tiles.append({ before: [original], after: [first], bytes: 32 });
    tiles.append({ before: [first, tile(0.2, 1)], after: [last, tile(0.7, 1)], bytes: 64 });
    const history = [];
    let live = [last, tile(0.7, 1)];
    history.push(createCompatibleRegionTileDiffCommandParts({ layerId: 'photo', kind: 'layer' }, tiles.diff(), () => ({
      restoreDrawableTilesChecked: (_layer, _kind, desired) => { live = [...desired]; },
    })));
    expect(history).toHaveLength(1);
    expect(tiles.diff().before).toHaveLength(2);
    history[0]!.undo();
    expect(new Uint8Array(live[0]!.data.buffer)).toEqual(new Uint8Array(original.data.buffer));
    history[0]!.redo();
    expect(new Uint8Array(live[0]!.data.buffer)).toEqual(new Uint8Array(last.data.buffer));
  });

  it('discards a tile returned exactly to its initial state', () => {
    const tiles = new HealStrokeTiles();
    tiles.append({ before: [tile(0.1)], after: [tile(0.9)], bytes: 32 });
    tiles.append({ before: [tile(0.9)], after: [tile(0.1)], bytes: 32 });
    expect(tiles.diff()).toEqual({ before: [], after: [], bytes: 0 });
  });
});
