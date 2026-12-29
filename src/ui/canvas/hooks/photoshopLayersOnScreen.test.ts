import { expect, it, vi } from 'vitest';

import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { photoshopAsOnePicture } from '@/lib/project/photoshopOnePicture';
import { createDocument, remapImportedDocumentIds } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { placePhotoshopLayers } from './photoshopLayersOnScreen';

const SIDE = 32;
/** A photo with something in it: a picture of one color counts as none. */
const picture = (shift: number) => ({
  width: SIDE, height: SIDE, data: Uint8Array.from({ length: SIDE * SIDE * 4 }, (_, at) => (at % 4 === 3 ? 255 : 40 + (at >> 7) * 3 + shift)),
});
const names = ['Ground', 'Box'];
const layers = names.map((name) => createRasterLayer({ name, width: SIDE, height: SIDE }));
const parsed = {
  canCompareLayers: true, compositeAsset: picture(0), document: createDocument({ name: 'Poster', width: SIDE, height: SIDE, layers }), fidelity: 'full', header: {},
  layerAssets: Object.fromEntries(layers.map(({ id }) => [id, picture(9)])), maskAssets: {}, warnings: [],
} as unknown as ParsedPhotoshopDocument;

/** A graphics card that shows the layers as `drawn`. */
async function open(drawn: { width: number; height: number; data: Uint8Array }, more: { keepsLayers?: boolean; assertWanted?: () => void; parsed?: Partial<ParsedPhotoshopDocument> } = {}) {
  const held = new Set<string>();
  const renderer = {
    caps: { colorBufferFloat: true, maxTextureSize: 4096 }, captureCompositeSampleAsync: vi.fn(async () => drawn),
    disposeLayerResource: (id: string) => { held.delete(id); }, uploadPixelsToLayer: (id: string) => { held.add(id); },
  };
  const opening = placePhotoshopLayers({ ...parsed, ...more.parsed }, {
    asOnePicture: more.keepsLayers ? null : photoshopAsOnePicture, assertWanted: more.assertWanted ?? (() => undefined), makeRoom: () => undefined,
    remap: remapImportedDocumentIds, renderer: renderer as never, sourceProvenance: undefined,
  });
  return { held, opened: await opening.catch((error: unknown) => error as Error) };
}

it('opens a Photoshop file whose layers look different here as its finished picture', async () => {
  const { held, opened } = await open(picture(40));
  if (opened instanceof Error) throw opened;
  expect(opened).toMatchObject({ isOnePicture: true, document: { layers: [{ name: 'Picture' }] }, project: { warnings: [{ code: 'layers-look-different' }] } });
  // Nothing of the layers stays on the graphics card.
  expect([...held]).toEqual(opened.document.layers.map(({ id }) => id));
});

it.each([
  ['look as they were saved', picture(3), {}],
  ['were asked for', picture(40), { keepsLayers: true }],
  ['have no finished picture beside them', picture(40), { parsed: { canCompareLayers: false } }],
  ['lie beside an empty picture', picture(40), { parsed: { compositeAsset: { ...picture(0), data: new Uint8Array(SIDE * SIDE * 4).fill(255) } } }],
])('keeps layers that %s', async (_why, drawn, more) => {
  const { opened } = await open(drawn, more);
  expect(opened).toMatchObject({ isOnePicture: false, document: { layers: names.map((name) => ({ name })) } });
});

it('leaves nothing on the graphics card when the opening is cancelled while it compares', async () => {
  let asked = 0;
  const { held, opened } = await open(picture(40), { assertWanted: () => { asked += 1; if (asked > 1) throw new Error('cancelled'); } });
  expect(opened).toEqual(new Error('cancelled'));
  expect(held.size).toBe(0);
});
