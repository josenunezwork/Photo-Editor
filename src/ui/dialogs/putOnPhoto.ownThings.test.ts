import { expect, it } from 'vitest';

import { BADGE_DESIGNS } from '@/lib/badge/badgeDesigns';
import { replaceLayers, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { makeSingleLayerDocument } from '@/test/factories';
import { makeBadge } from '@/ui/badges/makeBadge';
import { documentWithPutOn, effectOfPutOn, putOnPhoto } from '@/ui/dialogs/putOnPhoto';

const photo = (): Document => {
  const document = makeSingleLayerDocument({}, { name: 'photo.jpg', width: 1000, height: 1000 });
  return { ...document, layers: document.layers.map((layer) => ({ ...layer, size: { w: 1000, h: 1000 }, sourceSize: { w: 1000, h: 1000 } })) };
};
const withLayers = (document: Document, ...layers: Layer[]): Document => replaceLayers(document, [...document.layers, ...layers], document.activeLayerId);
const read = { readLayerPixels: ({ sourceSize }: Layer) => ({ width: sourceSize.w, height: sourceSize.h, data: new Uint8Array(4) }) };
const pasted = (value: string): Layer => ({ ...createRasterLayer({ name: 'Pasted Image', width: 400, height: 400 }), offset: { x: 40, y: 560 },
  sourceProvenance: { version: 1, importMode: 'placed', original: { name: 'Pasted Image.png', type: 'image/png', byteSize: 9, lastModified: null, fingerprint: { algorithm: 'sha-256', value } } } as unknown as Layer['sourceProvenance'] });
const badge = (document: Document, words: string): Document => {
  const { group, shape, text } = makeBadge(document, { design: BADGE_DESIGNS.find(({ id }) => id === 'pill')!, place: { corner: 'top-right' }, colors: { fill: '#335533', ink: '#ffffff' }, under: null, words, fontFamily: 'Inter' }, 8192)!;
  return withLayers(document, group, shape, text);
};

it('leaves an own pasted picture when another pasted picture of the same size is given at its place', () => {
  const own = pasted('a'.repeat(64)), given = putOnPhoto(withLayers(photo(), pasted('b'.repeat(64))), read), document = withLayers(photo(), own);
  expect(documentWithPutOn(document, given).document.layers.map(({ id }) => id)).toContain(own.id);
  expect(effectOfPutOn(document, given)).toEqual({ goes: [], covered: ['Pasted Image'], partly: [] });
});

it('names an own picture that is covered in part, and not one whose corner is only touched', () => {
  const given = putOnPhoto(withLayers(photo(), pasted('b'.repeat(64))), read);
  const at = (x: number, y: number) => effectOfPutOn(withLayers(photo(), { ...pasted('a'.repeat(64)), offset: { x, y } }), given);
  expect(at(340, 560)).toEqual({ goes: [], covered: [], partly: ['Pasted Image'] });
  expect(at(340, 260)).toEqual({ goes: [], covered: [], partly: [] });
});

it('still replaces the very same picture at the same place', () => {
  const own = pasted('a'.repeat(64)), given = putOnPhoto(withLayers(photo(), pasted('a'.repeat(64))), read), document = withLayers(photo(), own);
  expect(documentWithPutOn(document, given).document.layers.filter(({ name }) => name === 'Pasted Image')).toHaveLength(1);
});

it('names a thing given before that was moved or faded by hand since, and says nothing of one left as it was given', () => {
  const given = putOnPhoto(badge(photo(), 'Summer'), read), first = documentWithPutOn(photo(), given).document;
  expect(effectOfPutOn(first, given).goes).toEqual([]);
  const changed = (change: Partial<Layer>): Document => ({ ...first, layers: first.layers.map((layer) => (layer.vector || layer.text ? { ...layer, ...change } : layer)) });
  expect(effectOfPutOn(changed({ offset: { x: 300, y: 300 } }), given).goes).toEqual(['Summer']);
  expect(effectOfPutOn(changed({ opacity: 0.5 }), given).goes).toEqual(['Summer']);
});
