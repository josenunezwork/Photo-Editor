import { afterEach, expect, it, vi } from 'vitest';

import type { TraceResult } from '@/lib/vector/traceTypes';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { useEditorStore } from '@/state/editorStore';

import { keepShapes, planShapes } from './keepShapes';
import { chosenPicture } from './pictureToTrace';

const seen = { backgroundColor: null, hasTransparency: false, isPaperLighting: false, recommended: { colors: 2, detail: 50, leaveBackgroundOut: false, preset: 'print', smoothness: 50 }, uniformBackground: false } as const;

/** Two colors, each over the whole of a picture of 100 by 50 pixels. */
const traced: TraceResult = {
  analysis: seen, elapsedMs: 0, height: 50, totalAnchors: 8, width: 100, workingHeight: 50, workingWidth: 100,
  layers: ['#1c3c78', '#e65244'].map((color) => ({
    anchorCount: 4, color, pixelArea: 5000,
    content: { shapes: [{
      fill: { alpha: 1, color, enabled: true }, id: color, stroke: { alpha: 1, color: '#000000', enabled: false, width: 0 },
      path: { subpaths: [{ anchors: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], closed: true }] },
    }] },
  })),
};

afterEach(() => { useEditorStore.getState().setResourceBridge(null); vi.unstubAllGlobals(); });

it('puts the shapes where the chosen layer is, in one step that can be taken back and done again', async () => {
  vi.stubGlobal('window', globalThis);
  const ground = createRasterLayer({ height: 400, id: 'ground', name: 'Photo', width: 400 });
  const logo = { ...createRasterLayer({ height: 50, id: 'logo', name: 'Logo', width: 100 }), offset: { x: 100, y: 200 }, size: { h: 100, w: 200 } };
  useEditorStore.getState().setDocument(createDocument({ activeLayerId: 'logo', height: 400, layers: [ground, logo], name: 'Photo', width: 400 }));
  const drawn = new Set<string>();
  const bridge = { disposeLayer: (id: string) => { drawn.delete(id); }, installLayerPixelsChecked: ({ id }: { id: string }) => { drawn.add(id); return true; }, maxTextureSize: 4096 };
  useEditorStore.getState().setResourceBridge(bridge as unknown as LayerResourceBridge);
  const document = useEditorStore.getState().document!, layer = chosenPicture(document);
  expect(layer?.id).toBe('logo');

  expect(await keepShapes({ document, layer }, traced, new AbortController().signal, () => undefined)).toBeNull();
  const after = useEditorStore.getState().document!, group = after.layers.find(({ type }) => type === 'group')!;
  expect(after.layers.map(({ name, visible }) => [name, visible])).toEqual([['Photo', true], ['Logo', false], [group.name, true], ['Dark blue', true], ['Red', true]]);
  const { offset, vector } = after.layers.at(-1)!, corners = vector!.shapes[0]!.path.subpaths[0]!.anchors.map(({ x, y }) => [x + offset.x, y + offset.y]);
  expect(corners).toEqual([[100, 200], [300, 200], [300, 300], [100, 300]]);
  expect(drawn.size).toBe(2);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document!.layers.map(({ visible }) => visible)).toEqual([true, true]);
  expect(drawn.size).toBe(0);
  useEditorStore.getState().redo();
  expect(drawn.size).toBe(2);
});

it('gives all colors one layer where the memory is too small for one each', () => {
  const layer = createRasterLayer({ height: 8000, id: 'photo', name: 'Photo', width: 12000 });
  const { after, layers } = planShapes({ document: createDocument({ height: 8000, layers: [layer], name: 'Photo', width: 12000 }), layer: null }, traced, 16384);
  expect(layers).toHaveLength(1);
  expect(layers[0]!.vector!.shapes.map(({ fill }) => fill.color)).toEqual(['#1c3c78', '#e65244']);
  expect(after.layers.at(0)!.visible).toBe(false);
});
