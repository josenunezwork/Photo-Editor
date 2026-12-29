import { expect, it, vi } from 'vitest';

import { BADGE_DESIGNS } from '@/lib/badge/badgeDesigns';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { makeBadge } from '@/ui/badges/makeBadge';
import { useGiveEditStore } from '@/state/giveEditStore';
import { offerEditToOthers } from './pasteAdjustments';
import { documentWithPutOn, putOnPhoto } from './putOnPhoto';

vi.mock('@/lib/text/text', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/text/text')>(), measureTextInkBounds: () => null }));

const photo = (width: number, height: number): Document => {
  const document = makeSingleLayerDocument({}, { name: 'photo.jpg', width, height });
  return { ...document, layers: document.layers.map((layer) => ({ ...layer, size: { w: width, h: height }, sourceSize: { w: width, h: height } })) };
};
const withLayers = (document: Document, ...layers: Layer[]): Document => replaceLayers(document, [...document.layers, ...layers], document.activeLayerId);
const priced = (document: Document, words: string, corner: 'top-left' | 'top-right' = 'top-right'): Document => {
  const { group, shape, text } = makeBadge(document, { design: BADGE_DESIGNS.find(({ id }) => id === 'price-tag')!, place: { corner }, colors: { fill: '#335533', ink: '#ffffff' }, under: null, words, fontFamily: 'Inter' }, 8192)!;
  return withLayers(document, group, shape, text);
};
const logo = (document: Document) => withLayers(document, { ...createRasterLayer({ name: 'logo', width: 300, height: 80 }), offset: { x: document.width - 340, y: document.height - 120 } });
const read = { readLayerPixels: ({ sourceSize }: Layer) => ({ width: sourceSize.w, height: sourceSize.h, data: new Uint8Array(4) }) };
const wordsOn = ({ layers }: Document) => layers.flatMap(({ text }) => text?.content ?? []);

it('puts a new price in the place of the one given before, also when it was moved since, and leaves other words alone', () => {
  const signed = logo(priced(photo(1500, 1000), '$25'));
  const first = documentWithPutOn(photo(1000, 1500), putOnPhoto(signed, read)).document;
  expect(wordsOn(first)).toEqual(['$25']);
  const caption = priced(photo(10, 10), 'x').layers.at(-1)!;
  const captioned = withLayers(first, { ...caption, id: 'caption', parentId: null, text: { ...caption.text!, content: 'Handmade mug' }, offset: { x: 40, y: 1300 } });
  for (const corner of ['top-right', 'top-left'] as const) {
    const again = documentWithPutOn(captioned, putOnPhoto(logo(priced(photo(1500, 1000), '$29', corner)), read)).document;
    expect(wordsOn(again)).toEqual(['Handmade mug', '$29']);
    expect(again.layers.filter(({ name }) => name === 'logo')).toHaveLength(1);
    expect(again.layers).toHaveLength(captioned.layers.length);
  }
});

it('keeps a thing at its corner and at its share of the short edge', () => {
  const { document, toDraw } = documentWithPutOn(photo(6000, 4000), putOnPhoto(logo(photo(1500, 1000)), read));
  expect(layerContentBounds(document.layers.at(-1)!)).toEqual({ x: 6000 - 4 * 340, y: 4000 - 4 * 120, w: 1200, h: 320 });
  expect(toDraw).toHaveLength(1);
});

it('gives the light of the photo along when the logo placed last is the chosen layer', () => {
  const signed = priced(photo(1500, 1000), '$25'), offerFor = vi.fn(() => ({ photos: 1, open: vi.fn() }));
  const lit = replaceLayers(signed, signed.layers.map((layer, at) => (at === 0 ? { ...layer, effects: [{ id: 'light', type: 'exposure', params: { exposure: 1 }, enabled: true }] } : layer)), null);
  useGiveEditStore.setState({ placeOf: () => ({ projectId: 'p', photoId: 'a', others: 1 }), offerFor });
  const placed = createRasterLayer({ name: 'logo', width: 300, height: 80 });
  useEditorStore.setState({ resourceBridge: read as never });
  expect(offerEditToOthers({ ...withLayers(lit, placed), activeLayerId: placed.id })).toBe(true);
  expect(offerFor).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    items: [expect.objectContaining({ node: expect.objectContaining({ type: 'exposure' }) })], putOn: [expect.objectContaining({ kind: 'badge' }), expect.objectContaining({ label: 'logo' })] }));
});

it('leaves the photo itself, a shadow under it, paint and masked layers where they are', () => {
  const document = photo(1500, 1000), [picture] = document.layers as [Layer];
  const paint = { ...picture, id: 'paint' }, masked = { ...createRasterLayer({ name: 'cut', width: 30, height: 30 }), hasMask: true };
  expect(putOnPhoto(withLayers(document, paint, masked), read)).toEqual([]);
});
