import { expect, it, vi } from 'vitest';

import { tileRectsForDirtyRect, type RawTextureTileSnapshot } from '@/engine/gl/rasterTileRects';
import { vectorPaintBounds, vectorPathBounds } from '@/lib/vector/vector';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, type VectorContent } from '@/model/VectorContent';

import type { LayerResourceBridge } from './layerResourceBridge';
import { prepareVectorTileChange, VECTOR_BLOCK_BYTES_PER_PIXEL, writeVectorTiles, type VectorDrawing } from './vectorTileChange';

const shape = (x: number, y: number, w: number, h: number, level: number): VectorContent => ({ shapes: [{
  id: 'shape', path: shapePathFromRect('rect', { x, y, w, h }), fill: createVectorFill({ alpha: level / 255 }), stroke: createVectorStroke(),
}] });

/** A canvas that holds only the pixels a test wrote, so a layer of any size costs nothing. Tiles read bottom row first. */
function sparseCanvas() {
  const layers = new Map<string, Map<string, number>>();
  const read = (id: string, rect: { x: number; y: number; width: number; height: number }): RawTextureTileSnapshot => {
    const pixels = layers.get(id);
    const data = new Uint16Array(rect.width * rect.height * 4);
    if (pixels?.size) for (let at = 0; at < data.length; at += 4) {
      data.fill(pixels.get(`${rect.x + (at / 4) % rect.width},${rect.y + rect.height - 1 - Math.floor(at / 4 / rect.width)}`) ?? 0, at, at + 4);
    }
    return { role: 'resource-color', storage: 'rgba16f-half', ...rect, glY: 0, data };
  };
  const bridge = {
    readLayerPixelBounds: () => null,
    disposeBackup: (id: string) => { layers.delete(id); },
    installLayerPixelsChecked: (layer: { id: string }, w: number, _h: number, bytes: Uint8Array) => {
      const pixels = new Map<string, number>();
      for (let at = 0; at < bytes.length; at += 4) if (bytes[at]) pixels.set(`${(at / 4) % w},${Math.floor(at / 4 / w)}`, bytes[at]!);
      layers.set(layer.id, pixels);
      return true;
    },
    captureDrawableTiles: (_id: string, _kind: string, source: string, rects: readonly { x: number; y: number; width: number; height: number }[]) =>
      rects.map(rect => read(source, rect)),
    restoreDrawableTilesChecked: vi.fn((id: string, _kind: string, desired: readonly RawTextureTileSnapshot[], expected: readonly RawTextureTileSnapshot[]) => {
      const pixels = layers.get(id) ?? new Map<string, number>();
      for (const tile of expected) expect(read(id, { x: tile.x, y: tile.y, width: tile.width, height: tile.height }).data).toEqual(tile.data);
      for (const tile of desired) for (let at = 0; at < tile.data.length; at += 4) {
        const key = `${tile.x + (at / 4) % tile.width},${tile.y + tile.height - 1 - Math.floor(at / 4 / tile.width)}`;
        if (tile.data[at]) pixels.set(key, tile.data[at]!); else pixels.delete(key);
      }
      layers.set(id, pixels);
    }),
  };
  const render: VectorDrawing['render'] = (content, w, h, origin = { x: 0, y: 0 }) => {
    const box = vectorPathBounds(content.shapes[0]!.path)!;
    const bytes = new Uint8ClampedArray(w * h * 4);
    for (let y = Math.max(0, box.y - origin.y); y < Math.min(h, box.y + box.h - origin.y); y += 1) {
      for (let x = Math.max(0, box.x - origin.x); x < Math.min(w, box.x + box.w - origin.x); x += 1) {
        bytes.fill(Math.round(content.shapes[0]!.fill.alpha * 255), (y * w + x) * 4, (y * w + x) * 4 + 4);
      }
    }
    return bytes;
  };
  return { bridge: bridge as unknown as Parameters<typeof prepareVectorTileChange>[0]['bridge'] & LayerResourceBridge,
    drawing: { render, paintBounds: vectorPaintBounds, tileRects: tileRectsForDirtyRect }, write: bridge.restoreDrawableTilesChecked, shown: () => new Map(layers.get('shape')) };
}

it('counts a shape for its own area whatever the photo, and Undo of a drag returns the pixels it began with', () => {
  const canvas = sparseCanvas();
  const layerOf = (width: number, height: number) => createRasterLayer({ id: 'shape', name: 'Shape', width, height });
  const prepare = (width: number, height: number, next: VectorContent, base: Parameters<typeof prepareVectorTileChange>[0]['base'] = null, ceiling = Infinity) => {
    const asked: [number, number][] = [];
    const change = prepareVectorTileChange({ bridge: canvas.bridge, drawing: canvas.drawing, layer: layerOf(width, height), next, base, stageId: 'stage',
      admit: (kept, working) => { asked.push([kept, working]); return kept + working <= ceiling; } });
    return { change, asked, most: Math.max(...asked.map(([kept, working]) => kept + working)) };
  };

  // The same small shape on 1 MP and on 50 MP asks for the same memory, and a refusal comes before any pixel moves.
  const small = shape(300, 300, 90, 40, 200);
  const onLarge = prepare(8660, 5774, small);
  expect(onLarge.most).toBe(prepare(1200, 900, small).most);
  expect(onLarge.most).toBeLessThan(256 * 128 * VECTOR_BLOCK_BYTES_PER_PIXEL + 8192);
  expect(prepare(8660, 5774, small, null, onLarge.most - 1).change).toBeNull();
  expect(canvas.write).not.toHaveBeenCalled();

  // Wider than one block: the temporary part stays at one block, and each side of the edit is counted as it is kept.
  const start = prepare(6000, 4000, shape(100, 100, 1100, 12, 120)).change!;
  writeVectorTiles(canvas.bridge, 'shape', start.firstSteps, 'after');
  const atStart = canvas.shown();
  const first = prepare(6000, 4000, shape(100, 100, 1100, 18, 200));
  expect(Math.max(...first.asked.map(([, working]) => working))).toBeLessThanOrEqual(1024 * 1024 * VECTOR_BLOCK_BYTES_PER_PIXEL);
  writeVectorTiles(canvas.bridge, 'shape', first.change!.firstSteps, 'after');
  const second = prepare(6000, 4000, shape(140, 100, 40, 8, 90), first.change).change!;
  writeVectorTiles(canvas.bridge, 'shape', second.firstSteps, 'after');
  expect(canvas.shown().size).toBe(40 * 8);
  const kept = new Set([...second.steps.flatMap(step => [step.before, step.after]), ...second.shown.values()]);
  expect(second.bytes).toBe([...kept].reduce((sum, tile) => sum + tile.words.byteLength, 0));
  writeVectorTiles(canvas.bridge, 'shape', second.steps, 'before');
  expect(canvas.shown()).toEqual(atStart);
});
