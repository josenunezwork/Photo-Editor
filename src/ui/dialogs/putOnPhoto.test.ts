import { expect, it, vi } from 'vitest';

import { BADGE_DESIGNS } from '@/lib/badge/badgeDesigns';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { makeBadge } from '@/ui/badges/makeBadge';
import { useGiveEditStore } from '@/state/giveEditStore';
import { offerEditToOthers } from './pasteAdjustments';
import { documentWithPutOn, effectOfPutOn, putOnPhoto, staysOnPhoto } from './putOnPhoto';

vi.mock('@/lib/text/text', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/text/text')>(), measureTextInkBounds: ({ content, x, y }: TextContent) => ({ left: x, top: y, right: x + content.length * 20, bottom: y + 40 }) }));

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

it('replaces a price wherever it was moved to and however it is written, and names it and own words before they go', () => {
  const given = putOnPhoto(priced(photo(1500, 1000), '$29.00'), read);
  const badge = priced(photo(10, 10), 'x').layers.at(-1)!;
  const words = (id: string, content: string, x: number, y: number): Layer => ({ ...badge, id, parentId: null, text: { ...badge.text!, content }, offset: { x, y } });
  // As plain words, far from the corner: nothing but what it says shows that it is a price.
  const moved = withLayers(photo(1500, 1000), words('price', '25,00 €', 300, 700), words('size', '250 g', 600, 700));
  expect(wordsOn(documentWithPutOn(moved, given).document)).toEqual(['250 g', '$29.00']);
  expect(effectOfPutOn(moved, given)).toEqual({ goes: ['25,00 €'], covered: [], partly: [] });

  // Own words typed into the badge that was given: it is replaced, and the words are named.
  const first = documentWithPutOn(photo(1500, 1000), given).document;
  const typedOver = replaceLayers(first, first.layers.map((layer) => (layer.text ? { ...layer, text: { ...layer.text, content: 'Handmade in Lisbon' } } : layer)), null);
  expect(effectOfPutOn(first, given)).toEqual({ goes: [], covered: [], partly: [] });
  expect(effectOfPutOn(typedOver, given).goes).toEqual(['Handmade in Lisbon']);
  expect(wordsOn(documentWithPutOn(typedOver, given).document)).toEqual(['$29.00']);
  // The old price was moved away and other words lie in its place: one price stays.
  const both = withLayers(typedOver, words('price', '$25', 300, 700));
  expect(effectOfPutOn(both, given).goes).toEqual(['Handmade in Lisbon', '$25']);
  expect(wordsOn(documentWithPutOn(both, given).document)).toEqual(['$29.00']);
});

it('leaves what a person put on the photo, however much it looks like what is given, and says what gets covered', () => {
  const giving = putOnPhoto(logo(priced(photo(1500, 1000), '$25')), read);
  const mug = { ...createRasterLayer({ name: 'mug', width: 700, height: 600 }), offset: { x: 800, y: 400 } };
  const own = withLayers(priced(photo(1500, 1000), 'New', 'top-left'), mug);
  const once = documentWithPutOn(own, giving).document, twice = documentWithPutOn(once, giving).document;
  for (const after of [once, twice]) {
    expect(wordsOn(after)).toEqual(['New', '$25']);
    expect(after.layers.filter(({ name }) => name === 'mug' || name === 'logo').map(({ name }) => name)).toEqual(['mug', 'logo']);
  }
  expect(effectOfPutOn(own, giving)).toEqual({ goes: [], covered: [], partly: [] });
  // At the very place of the price: it stays too, and a person is told that it lies under it.
  expect(effectOfPutOn(priced(photo(1500, 1000), 'New'), giving)).toEqual({ goes: [], covered: ['New'], partly: [] });
  // The same logo placed by hand on both photos is one logo.
  expect(documentWithPutOn(logo(photo(1500, 1000)), putOnPhoto(logo(photo(1500, 1000)), read)).document.layers).toHaveLength(2);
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
  const file = { version: 1 } as unknown as NonNullable<Layer['sourceProvenance']>;
  expect(staysOnPhoto(withLayers(document, paint, { ...masked, sourceProvenance: file }), [])).toEqual(['cut']);
});
