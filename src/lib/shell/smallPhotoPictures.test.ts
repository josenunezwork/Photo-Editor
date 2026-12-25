import { expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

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
