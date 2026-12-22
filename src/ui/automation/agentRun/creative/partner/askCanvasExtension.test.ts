import { afterEach, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { askCanvasEdgeStrip, askCanvasExtensionSize, extendAskCanvas } from './askCanvasExtension';

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

it('extends a photo, and one in a group, but not under a look or a group with a mask', () => {
  const size = { width: 40, height: 20 };
  const install = vi.fn(() => true);
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', ...size });
  const look = createAdjustmentLayer({ id: 'over', name: 'Look', ...size, effects: [] }), group = createGroupLayer({ id: 'over', name: 'Group', ...size });
  const extend = (over: typeof look | typeof group) => {
    install.mockClear();
    const document = createDocument({ id: 'extend', name: 'Extend', ...size, layers: [photo, over] });
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setResourceBridge({ readLayerPixels: () => ({ ...size, data: new Uint8Array(40 * 20 * 4).fill(255) }), installLayerPixelsChecked: install, disposeLayer: () => {} } as unknown as LayerResourceBridge);
    return { outcome: extendAskCanvas({ aspect: [1, 1], side: 'auto' }), untouched: useEditorStore.getState().document === document, installs: install.mock.calls.length };
  };
  for (const over of [look, group]) {
    expect(extend(over)).toMatchObject({ outcome: 'extended', untouched: false });
    expect(extend({ ...over, hasMask: true })).toEqual({ outcome: 'unavailable', untouched: true, installs: 0 });
  }
});

it.each([
  [4000, 3000, { aspect: [1, 1], side: 'auto' }, { width: 4000, height: 4000, anchor: 'center' }],
  [3000, 4000, { aspect: [1, 1], side: 'auto' }, { width: 4000, height: 4000, anchor: 'center' }],
  [4000, 3000, { aspect: null, side: 'auto' }, { width: 4000, height: 4000, anchor: 'center' }],
  [3000, 3000, { aspect: null, side: 'auto' }, { width: 3750, height: 3000, anchor: 'center' }],
  [4000, 3000, { aspect: [16, 9], side: 'auto' }, { width: 5333, height: 3000, anchor: 'center' }],
  [4000, 3000, { aspect: null, side: 'left' }, { width: 5000, height: 3000, anchor: 'right' }],
  [4000, 3000, { aspect: null, side: 'top' }, { width: 4000, height: 3750, anchor: 'bottom' }],
] as const)('grows a %ix%i canvas to the requested shape', (width, height, canvas, expected) => {
  expect(askCanvasExtensionSize(width, height, canvas)).toEqual(expected);
});

it('does nothing when the photo already has the requested shape', () => {
  expect(askCanvasExtensionSize(3000, 3000, { aspect: [1, 1], side: 'auto' })).toBeNull();
});

it('samples the two edges the new space continues', () => {
  // 4x2 photo: left column red, right column blue, top row bright, bottom row dark.
  const width = 4, height = 2, pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const o = (y * width + x) * 4;
    pixels.set(x === 0 ? [255, 0, 0, 255] : x === width - 1 ? [0, 0, 255, 255] : [y === 0 ? 200 : 20, y === 0 ? 200 : 20, y === 0 ? 200 : 20, 255], o);
  }
  const sideways = askCanvasEdgeStrip(pixels, width, height, true);
  expect(sideways).toMatchObject({ width: 2, height: 2 });
  expect([...sideways.data.slice(0, 8)]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  const vertical = askCanvasEdgeStrip(pixels, width, height, false);
  expect(vertical).toMatchObject({ width: 4, height: 2 });
  expect([...vertical.data.slice(4, 8)]).toEqual([200, 200, 200, 255]);
  expect([...vertical.data.slice(16 + 4, 16 + 8)]).toEqual([20, 20, 20, 255]);
});
