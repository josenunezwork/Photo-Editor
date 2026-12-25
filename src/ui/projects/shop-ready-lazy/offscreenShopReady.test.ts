import { expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { thingUnderPress } from '@/ui/canvas/put-behind-lazy/thingUnderPress';
import { findThingInLayer } from '@/ui/canvas/segmentation-lazy/layerSubject';
import { findIn } from './offscreenShopReady';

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
