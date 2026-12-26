import { expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { loadLookPhotoAdaptation, measureLookPhoto } from './lookPhotoAdaptationLoader';
import { requestSmallPhotoPictures, type SmallPhotoSource, type SmallPhotoVariant } from './smallPhotoPictures';

const variants: SmallPhotoVariant[] = [
  { key: 'dark', kind: 'blend', mode: 'multiply' },
  { key: 'light', kind: 'blend', mode: 'screen' },
];

function setup() {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 32, height: 16 });
  const document = createDocument({ id: 'small-pictures', name: 'Photo', width: 32, height: 16, layers: [layer], activeLayerId: layer.id });
  const photo = { revision: 1, draws: 0, open: 0, onDraw: () => undefined as void };
  const source: SmallPhotoSource = {
    isBusy: () => false,
    renderer: {
      getSourceRevision: () => photo.revision,
      resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
      createDraftThumbnailSampler: () => {
        // A sampler copies the photo when it is made.
        const copied = photo.revision;
        photo.open += 1;
        const draw = () => ({ width: 1, height: 1, data: new Uint8Array([copied, 0, 0, 255]) });
        return {
          scale: 1, width: 1, height: 1, sample: draw, dispose: () => { photo.open -= 1; },
          sampleAsync: async () => { photo.draws += 1; photo.onDraw(); return draw(); },
        };
      },
    },
  };
  const shown: string[] = [];
  const request = (signal = new AbortController().signal) => requestSmallPhotoPictures({
    source, document, layerId: layer.id, variants, longEdge: 64, signal,
    onPicture: (key, picture) => { shown.push(`${key}:${picture?.data[0]}`); },
  });
  return { document, photo, request, shown, source };
}

it('reuses a picture only while the photo pixels are the ones it was drawn from', async () => {
  const { photo, request, shown } = setup();
  await request();
  await request();
  expect(photo.draws).toBe(2);

  photo.revision = 2;
  shown.length = 0;
  // The pixels move again under the first draw: nothing drawn from the older copy may be shown or filed.
  photo.onDraw = () => { photo.onDraw = () => undefined; photo.revision = 3; };
  expect(await request()).toBe('done');
  expect(shown).toEqual(['dark:3', 'light:3']);
  expect(photo.open).toBe(0);
});

it('publishes nothing once it is cancelled, and lets the next request draw', async () => {
  const { photo, request, shown } = setup();
  const controller = new AbortController();
  photo.onDraw = () => { controller.abort(); };
  expect(await request(controller.signal)).toBe('cancelled');
  expect(shown).toEqual([]);
  expect(photo.open).toBe(0);
  expect(await request()).toBe('done');
  expect(shown).toEqual(['dark:1', 'light:1']);
});

it('draws the filter that finds its own area, though a Look leaves it out', async () => {
  const { document, source } = setup();
  const onPicture = vi.fn();
  const skin: SmallPhotoVariant = { key: 'skin', kind: 'adjustment', type: 'smooth-skin' };
  await requestSmallPhotoPictures({ document, layerId: 'photo', longEdge: 1, onPicture, signal: new AbortController().signal, source, variants: [skin] });
  expect(onPicture).toHaveBeenCalledWith('skin', expect.objectContaining({ width: 1 }));
});

it('shrinks 1024 px neighbour-op samples before measuring Look adaptation and never caches null', async () => {
  const { lookPhotoAdaptation } = await loadLookPhotoAdaptation();
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 1024, height: 512 });
  const document = createDocument({ id: 'neighbour-look', name: 'Photo', width: 1024, height: 512, layers: [layer], activeLayerId: layer.id });
  const largeData = new Uint8Array(1024 * 512 * 4);
  for (let i = 0; i < 1024 * 512; i += 1) {
    largeData[i * 4] = 180; largeData[i * 4 + 1] = 140; largeData[i * 4 + 2] = 110; largeData[i * 4 + 3] = 255;
  }
  const source: SmallPhotoSource = {
    isBusy: () => false,
    renderer: {
      getSourceRevision: () => 1,
      resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
      createDraftThumbnailSampler: (_doc, edge) => {
        const w = edge, h = Math.max(1, Math.round(edge / 2));
        const data = edge === 1024 ? largeData : new Uint8Array(w * h * 4).fill(180);
        const draw = () => ({ width: w, height: h, data });
        return { scale: 1, width: w, height: h, sample: draw, sampleAsync: async () => draw(), dispose: () => undefined };
      },
    },
  };
  const neighbourLook: SmallPhotoVariant = {
    key: 'sketch-look', kind: 'look',
    preset: { id: 'custom-sketch', label: 'Sketch Look', nodes: [{ type: 'sketch', params: {} }] },
  };
  await requestSmallPhotoPictures({
    document, layerId: layer.id, longEdge: 128, onPicture: () => undefined,
    signal: new AbortController().signal, source, variants: [neighbourLook],
  });
  const spy = vi.fn(() => null);
  expect(measureLookPhoto(spy, { document, layerId: layer.id })).not.toBeNull();
  expect(spy).not.toHaveBeenCalled();

  // Bright non-specular skin/product highlights stay protected below 255, while specular white still allows warming.
  const skin = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i += 1) {
    skin[i * 4] = 240; skin[i * 4 + 1] = 210; skin[i * 4 + 2] = 190; skin[i * 4 + 3] = 255;
  }
  const skinAdapt = lookPhotoAdaptation({ width: 64, height: 64, data: skin })!;
  expect(skinAdapt.safeTemperaturePermille(500, 100)).toBeLessThan(200);

  const alpine = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i += 1) {
    const specular = i < 128; // ~3% bright neutral snow/cloud
    alpine[i * 4] = specular ? 253 : 170; alpine[i * 4 + 1] = specular ? 253 : 165; alpine[i * 4 + 2] = specular ? 253 : 160; alpine[i * 4 + 3] = 255;
  }
  const alpineAdapt = lookPhotoAdaptation({ width: 64, height: 64, data: alpine })!;
  expect(alpineAdapt.safeTemperaturePermille(500, 100)).toBe(500);

  // Small bright non-specular portrait skin highlights (~3% of frame) keep strict highlight protection instead of blasting to +50%.
  const portrait = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i += 1) {
    const cheek = i < 120; // ~3% bright warm skin highlight against a darker backdrop
    portrait[i * 4] = cheek ? 235 : 150; portrait[i * 4 + 1] = cheek ? 195 : 110; portrait[i * 4 + 2] = cheek ? 175 : 90; portrait[i * 4 + 3] = 255;
  }
  const portraitAdapt = lookPhotoAdaptation({ width: 64, height: 64, data: portrait })!;
  expect(portraitAdapt.safeTemperaturePermille(500, 100)).toBeLessThan(300);
});
