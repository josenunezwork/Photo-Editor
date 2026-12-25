import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { measureContactShadow } from '@/lib/layer/contactShadow';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

vi.mock('@/lib/vector/vector', async (load) => ({
  ...await load<typeof import('@/lib/vector/vector')>(),
  renderVectorToPixels: (_content: unknown, width: number, height: number) => new Uint8ClampedArray(width * height * 4),
}));

const SHADOW = { rect: { x: 8, y: 40, w: 30, h: 5 }, blur: 2 };
const store = () => useEditorStore.getState();

function setup() {
  const size = { width: 80, height: 60 };
  const other = createRasterLayer({ id: 'other', name: 'Other', ...size });
  const product = { ...createRasterLayer({ id: 'product', name: 'Product', ...size }), hasMask: true };
  store().setDocument(createDocument({ name: 'Shop photo', ...size, layers: [other, product], activeLayerId: product.id }));
  store().clearHistory();
  store().setResourceBridge({
    createLayer: () => {}, disposeLayer: () => {}, replaceLayerPixelsChecked: () => true,
  } as unknown as LayerResourceBridge);
  return { document: store().document!, product: store().document!.layers[1]! };
}

function expectProductChosen() {
  expect(store().activeLayerId).toBe('product');
  expect(store().document!.activeLayerId).toBe('product');
  expect(store().selectedLayerIds).toEqual(['product']);
}

beforeEach(() => { useEditorStore.setState({ resourceBridge: null }); });
afterEach(() => {
  store().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

it('keeps the product as the only chosen layer after its contact shadow, through Undo and Redo', async () => {
  const { document, product } = setup();
  useEditorStore.setState({ selectedLayerIds: ['other', 'product'] });
  expect(store().addContactShadow(document, product, SHADOW)).toBe(true);
  expect(store().document!.layers).toHaveLength(3);
  expect(store().document!.layers[2]).toBe(product);
  expectProductChosen();

  await store().undo();
  expect(store().document).toBe(document);
  expect(store().activeLayerId).toBe('product');
  await store().redo();
  expect(store().document!.layers).toHaveLength(3);
  expectProductChosen();
});

it('puts the next adjustment on the product, not on its shadow', () => {
  const { document, product } = setup();
  store().addContactShadow(document, product, SHADOW);
  store().addEffectToActiveLayer('sharpen');
  const [, shadow, sharpened] = store().document!.layers;
  expect(sharpened!.effects.map(effect => effect.type)).toEqual(['sharpen']);
  expect(shadow!.effects.map(effect => effect.type)).toEqual(['gaussian-blur']);
});

it('leaves the brush on the product mask when that is what was being painted', () => {
  const { document, product } = setup();
  useEditorStore.setState({ activeEditTarget: { kind: 'mask', layerId: 'product' } });
  store().addContactShadow(document, product, SHADOW);
  expect(store().activeEditTarget).toEqual({ kind: 'mask', layerId: 'product' });
});

it('still chooses a new shape', () => {
  setup();
  store().addShapeLayer('rect', { x: 4, y: 4, w: 20, h: 10 }, { fill: createVectorFill(), stroke: createVectorStroke() });
  const shape = store().document!.layers[2]!;
  expect(shape.vector).toBeDefined();
  expect(store().activeLayerId).toBe(shape.id);
  expect(store().selectedLayerIds).toEqual([shape.id]);
});

it('lays the shadow under every leg of a chair, and leaves a flat base its thin one', () => {
  const size = { width: 100, height: 100 };
  const draw = (boxes: readonly (readonly [number, number, number, number])[]) => {
    const data = new Uint8Array(100 * 100 * 4);
    for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * 100 + x) * 4 + 3] = 255;
    return measureContactShadow(createRasterLayer({ id: 'p', name: 'P', ...size }), { ...size, data }, null, size)!.rect;
  };
  // A seat with an armrest past it, and four legs that end at different heights.
  const chair = draw([[20, 10, 80, 50], [80, 20, 90, 24], [22, 50, 26, 80], [40, 50, 44, 68], [60, 50, 64, 90], [76, 50, 80, 74]]);
  expect(chair.x).toBeLessThan(22);
  expect(chair.x + chair.w).toBeGreaterThan(80);
  expect(chair.y).toBeLessThan(68);
  expect(chair.y + chair.h).toBeGreaterThan(90);
  const box = draw([[20, 10, 80, 90]]);
  expect(box.h).toBeLessThan(5);
  expect(box.y).toBeGreaterThan(85);
});
