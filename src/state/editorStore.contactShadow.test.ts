import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { hasExistingContactShadow, measureContactShadow } from '@/lib/layer/contactShadow';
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
  // The same with a backrest that was cut loose from the seat.
  const loose = draw([[24, 5, 76, 45], [20, 50, 80, 58], [22, 58, 26, 80], [60, 58, 64, 90], [76, 58, 80, 74]]);
  expect(loose.y + loose.h).toBeGreaterThan(90);
  const box = draw([[20, 10, 80, 90]]);
  expect(box.h).toBeLessThan(5);
  expect(box.y).toBeGreaterThan(85);
});

it('lays the shadow where a base seen at an angle stands, and gives a thing on the wall none', () => {
  const size = { width: 100, height: 100 };
  const measure = (shows: (x: number, y: number) => boolean) => {
    const data = new Uint8Array(100 * 100 * 4);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) if (shows(x, y)) data[(y * 100 + x) * 4 + 3] = 255;
    return measureContactShadow(createRasterLayer({ id: 'p', name: 'P', ...size }), { ...size, data }, null, size);
  };
  // A cabinet with its nearest corner at x 35, y 85; the base runs up to 79 at the left and to 75 at the right.
  const underside = (x: number) => x < 35 ? 85 - (35 - x) * 0.4 : 85 - (x - 35) * 0.2;
  const { rect } = measure((x, y) => x >= 20 && x < 85 && y > 10 && y <= underside(x))!;
  const front = (x: number) => rect.y + rect.h / 2 + (rect.h / 2) * Math.sqrt(Math.max(0, 1 - ((x - rect.x - rect.w / 2) / (rect.w / 2)) ** 2));
  // No bare floor between the base and the pool, nor a pool that lies in front of it.
  for (const x of [35, 45, 55, 65, 75]) {
    expect(front(x)).toBeGreaterThan(underside(x) - 1);
    expect(front(x)).toBeLessThan(underside(x) + 10);
    expect(rect.y).toBeLessThan(underside(x));
  }
  expect(measure((x, y) => x >= 20 && x < 80 && y > 5 && y < 30)).toBeNull();
});

it('detects an existing contact shadow layer or preserved soft cutout shadow without suppressing dark feathered cutouts', () => {
  const { document, product } = setup();
  const clean = new Uint8Array(80 * 60 * 4);
  for (let y = 10; y < 44; y += 1) for (let x = 20; x < 60; x += 1) clean.set([160, 90, 60, 255], (y * 80 + x) * 4);
  expect(hasExistingContactShadow(document, product, { width: 80, height: 60, data: clean }, null)).toBe(false);
  store().addContactShadow(document, product, SHADOW);
  const after = store().document!;
  expect(hasExistingContactShadow(after, after.layers[2]!, { width: 80, height: 60, data: clean }, null)).toBe(true);
  // Case-insensitive shadow layer match (e.g. Project Method's 'Contact shadow').
  const pmShadow = createRasterLayer({ id: 'pm-shadow', name: 'Contact shadow', width: 80, height: 60 });
  const pmDoc = createDocument({ name: 'PM', width: 80, height: 60, layers: [pmShadow, product], activeLayerId: product.id });
  expect(hasExistingContactShadow(pmDoc, product, { width: 80, height: 60, data: clean }, null)).toBe(true);
  // A cutout that already carries a soft neutral shadow below its solid foot is detected, including when rotated 180°.
  const withSoft = clean.slice();
  for (let y = 46; y < 53; y += 1) for (let x = 22; x < 64; x += 1) withSoft.set([30, 30, 30, 90], (y * 80 + x) * 4);
  expect(hasExistingContactShadow(document, product, { width: 80, height: 60, data: withSoft }, null)).toBe(true);
  const rotData = new Uint8Array(80 * 60 * 4);
  for (let y = 16; y < 50; y += 1) for (let x = 20; x < 60; x += 1) rotData.set([160, 90, 60, 255], (y * 80 + x) * 4);
  for (let y = 5; y < 14; y += 1) for (let x = 18; x < 62; x += 1) rotData.set([30, 30, 30, 90], (y * 80 + x) * 4);
  expect(hasExistingContactShadow(document, { ...product, rotation: Math.PI }, { width: 80, height: 60, data: rotData }, null)).toBe(true);
  // A plain dark neutral cutout with a 4 px feathered bottom mask edge is NOT mistaken for a preserved cast shadow.
  const darkFeathered = new Uint8Array(80 * 60 * 4);
  for (let y = 10; y < 44; y += 1) for (let x = 20; x < 60; x += 1) darkFeathered.set([40, 40, 45, 255], (y * 80 + x) * 4);
  for (let dy = 0; dy < 4; dy += 1) for (let x = 20; x < 60; x += 1) darkFeathered.set([40, 40, 45, Math.round(180 * (1 - dy / 4))], ((44 + dy) * 80 + x) * 4);
  expect(hasExistingContactShadow(document, product, { width: 80, height: 60, data: darkFeathered }, null)).toBe(false);
});
