import { expect, it, onTestFinished, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { captureOffscreenPhoto } from '@/ui/canvas/hooks/photoAtSave';
import { thingUnderPress } from '@/ui/canvas/put-behind-lazy/thingUnderPress';
import { findThingInLayer } from '@/ui/canvas/segmentation-lazy/layerSubject';
import { createOffscreenShopReady, findIn } from './offscreenShopReady';

const offscreen = vi.hoisted(() => ({ renderer: {} }));
vi.mock('@/engine/Compositor', () => ({ Compositor: vi.fn(function Compositor() { return offscreen.renderer; }) }));
vi.mock('@/ui/canvas/hooks/photoAtSave', { spy: true });
const finder = vi.hoisted(() => vi.fn(async (_photo: { width: number; height: number; rgba: Uint8Array; hint?: unknown }) => null));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: finder }));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runSubjectCutoutWorker: finder, runPointObjectWorker: async () => null }));

const width = 2496, height = 1664;
function largePhoto() {
  const layer = createRasterLayer({ name: 'Photo', width, height }), document = createDocument({ name: 'Photo', width, height, layers: [layer] });
  const sample = (_document: unknown, edge: number) => {
    const scale = Math.min(1, edge / width), w = Math.round(width * scale), h = Math.round(height * scale);
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
  };
  const renderer = { captureCompositeSample: sample, captureCompositeSampleAsync: async (picture: unknown, edge: number) => sample(picture, edge),
    refineSubjectCutoutGpu: async () => null } as unknown as Compositor;
  return { document, layer, renderer };
}

it.each([
  ['Make Shop-Ready on a project', () => { const { document, renderer } = largePhoto(); return findIn(renderer, document, new AbortController().signal); }],
  ['Replace Contents', () => { const { layer, renderer } = largePhoto(); return findThingInLayer(renderer, layer); }],
  ['Put Behind', () => { const { document, renderer } = largePhoto(); return thingUnderPress(document, 'none', { x: 1248, y: 416 }, renderer, new AbortController().signal); }],
])('%s tells the finder the size of the picture it hands over, for a photo over 1500 px', async (name, look) => {
  finder.mockClear();
  await look().catch(() => null);
  expect(finder).toHaveBeenCalled();
  for (const [photo] of finder.mock.calls) {
    expect(photo.width).toBe(1500);
    expect(photo.rgba.length).toBe(photo.width * photo.height * 4);
  }
  if (name === 'Put Behind') expect(finder.mock.calls.at(-1)![0].hint).toEqual({ point: { x: 0.5, y: 0.25 } });
});

it('makes a photo that also holds a hidden group with a mask, and cuts that mask with the photo', () => {
  const size = { width: 60, height: 40 }, pixels = size.width * size.height;
  const photo = createRasterLayer({ name: 'Photo', ...size }), hidden = createGroupLayer({ name: 'Hidden', ...size, hasMask: true, visible: false });
  const inProduct = (at: number) => at % size.width >= 20 && at % size.width < 36 && at >= 12 * size.width && at < 28 * size.width;
  const picture = { ...size, data: Uint8ClampedArray.from({ length: pixels * 4 }, (_, at) => (inProduct(at >> 2) && at % 4 !== 3 ? 90 : 255)) };
  const masks = new Map([[hidden.id, { ...size, data: new Uint8Array(pixels * 4).fill(255) }]]);
  offscreen.renderer = {
    caps: { maxTextureSize: 4096 }, captureCompositeSample: () => picture, readLayerSampleSrgb: () => ({ pixels: picture }), effectReach: () => 0,
    createLayerTexture: vi.fn(), disposeLayerResource: vi.fn(), replaceLayerPixelsChecked: () => true, maskIsGone: () => false,
    createMask: ({ id, sourceSize: { h, w } }: Layer) => { masks.set(id, { width: w, height: h, data: new Uint8Array(w * h * 4) }); },
    uploadMaskDataTopDown: (id: string, width: number, height: number, data: Float32Array) => {
      masks.set(id, { width, height, data: Uint8Array.from({ length: data.length * 4 }, (_, at) => data[at >> 2]! * 255) });
    },
    readMaskPixelsSrgb: ({ id }: Layer) => masks.get(id) ?? null,
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const selection = createSelectionFromNormalizedMask(size.width, size.height, Float32Array.from({ length: pixels }, (_, at) => Number(inProduct(at))));
  const { document } = createOffscreenShopReady().make({
    savedSelections: [createSavedSelection({ id: 'cup', name: 'Cup', selection })!],
    document: createDocument({ name: 'Photo', ...size, layers: [photo, hidden] }), fileDigest: null, release: vi.fn(),
    cutout: { selection, doubt: null },
  });
  expect(document.width).toBe(document.height);
  // A project whose mask has another size than its photo does not open.
  expect(masks.get(hidden.id)).toMatchObject({ width: document.width, height: document.height });
  // The product lies in the middle of the square, and so does what was saved of it.
  const [cup] = vi.mocked(captureOffscreenPhoto).mock.calls[0]![2]!;
  expect(cup).toMatchObject({ width: document.width, height: document.height, bounds: { w: 16, h: 16 } });
  expect(Math.abs(cup!.bounds.x * 2 + 16 - document.width)).toBeLessThanOrEqual(1);
});
