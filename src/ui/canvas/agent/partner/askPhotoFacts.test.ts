import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { ReadbackPixels } from '@/engine/Compositor';
import { fillsClearPixels, readAskPhotoFacts, type AskPhotoFacts } from './askPhotoFacts';
import { renderAskStarterThumbnailsBatchV1, type AskStarterWorkingCutoutV1, type CreativePartnerStarterThumbnailRenderer } from './askStarterThumbnails';

type Rgba = readonly [number, number, number, number];
const WIDTH = 64, HEIGHT = 48;
const product = (x: number, y: number) => x >= 20 && x < 44 && y >= 12 && y < 36;
const photo = (at: (x: number, y: number) => Rgba): ReadbackPixels => {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) data.set(at(x, y), (y * WIDTH + x) * 4);
  return { width: WIDTH, height: HEIGHT, data };
};
const onBackdrop = (backdrop: Rgba) => photo((x, y) => product(x, y) ? [150, 60, 40, 255] : backdrop);

it('reads a photo already on white, and the slightly uneven white a JPEG leaves', () => {
  expect(readAskPhotoFacts(onBackdrop([255, 255, 255, 255]))).toEqual({ transparent: false, backdrop: 'white' });
  expect(readAskPhotoFacts(photo((x, y) => product(x, y) ? [150, 60, 40, 255] : [252 + (x + y) % 3, 253, 254, 255])).backdrop).toBe('white');
});

it('reads a light grey sweep as light, and a busy or dark photo as neither', () => {
  expect(readAskPhotoFacts(onBackdrop([232, 232, 232, 255])).backdrop).toBe('light');
  expect(readAskPhotoFacts(onBackdrop([40, 44, 50, 255])).backdrop).toBeNull();
  expect(readAskPhotoFacts(photo((x, y) => [(x * 37) % 256, (y * 53) % 256, (x * y) % 256, 255])).backdrop).toBeNull();
});

it('does not call a white wall above a table white', () => {
  expect(readAskPhotoFacts(photo((x, y) => y >= HEIGHT - 6 ? [120, 80, 50, 255] : product(x, y) ? [150, 60, 40, 255] : [255, 255, 255, 255])).backdrop).not.toBe('white');
});

it('reads a cutout as transparent, but not a stray clear pixel or an evenly faded photo', () => {
  expect(readAskPhotoFacts(onBackdrop([0, 0, 0, 0]))).toEqual({ transparent: true, backdrop: null });
  expect(readAskPhotoFacts(photo((x, y) => x === 0 && y === 0 ? [0, 0, 0, 0] : [90, 90, 90, 255])).transparent).toBe(false);
  expect(readAskPhotoFacts(photo(() => [90, 90, 90, 128])).transparent).toBe(false);
});

it('sees a fill of clear pixels, and no fill where nothing was clear', () => {
  const cutout = onBackdrop([0, 0, 0, 0]).data, white = onBackdrop([255, 255, 255, 255]).data;
  expect(fillsClearPixels(cutout, white)).toBe(true);
  expect(fillsClearPixels(white, white)).toBe(false);
  expect(fillsClearPixels(cutout, cutout)).toBe(false);
});

async function batch(plain: ReadbackPixels, look: ReadbackPixels, cutout: AskStarterWorkingCutoutV1 | null, status: 'no-subject' | 'too-large' | null = null) {
  const document = createBlankDocument(640, 480);
  const renderer: CreativePartnerStarterThumbnailRenderer = {
    getSourceRevision: () => 1, resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
    createDraftThumbnailSampler: () => ({ width: WIDTH, height: HEIGHT, scale: 0.1, setMask: vi.fn(), dispose: () => undefined,
      sample: variant => variant === document ? plain : look }),
  };
  const looks = new Map<string, string | null>(), facts: AskPhotoFacts[] = [], statuses: string[] = [];
  await renderAskStarterThumbnailsBatchV1({ source: { document, renderer, contentKey: 'k' }, starters: [],
    subjectStarters: [{ text: 'make the background pure white', group: 'background' }], prepareSubjectCutout: async () => cutout,
    getSubjectStatus: () => status, signal: new AbortController().signal, encodePixels: () => 'data:image/test;look',
    onFacts: value => facts.push(value), onSubjectStatus: value => statuses.push(value), onLook: (text, url) => { looks.set(text, url); } });
  return { looks, facts, statuses };
}

it('reports the facts once and keeps White background on offer for a cutout, whose clear pixels it fills', async () => {
  const alpha = Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => product(i % WIDTH, Math.floor(i / WIDTH)) ? 255 : 0);
  const result = await batch(onBackdrop([0, 0, 0, 0]), onBackdrop([255, 255, 255, 255]), { width: WIDTH, height: HEIGHT, alpha, backgroundFeatureless: true });
  expect(result.facts).toEqual([{ transparent: true, backdrop: null }]);
  expect(result.looks.get('make the background pure white')).toBe('data:image/test;look');
});

it('says there is no subject only when the search finished without one', async () => {
  const plain = onBackdrop([40, 44, 50, 255]);
  expect((await batch(plain, plain, null, 'no-subject')).statuses).toEqual(['no-subject']);
  expect((await batch(plain, plain, null, 'too-large')).statuses).toEqual(['unavailable']);
  expect((await batch(plain, plain, null, null)).statuses).toEqual(['unavailable']);
});
