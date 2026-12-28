import { describe, expect, it } from 'vitest';

import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { MARK_REMOVAL_LAYER_NAME } from '@/lib/layer/photoPatch';
import { isTextMovedByHand, markTextMovedByHand } from '@/lib/text/readableInk';
import { readableTextOf, refitReadableText } from '@/lib/text/readableText';
import { readCalmMap, withFindings } from '@/lib/text/wordsOnPhoto/calmMap';
import { createBlankDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent, type LayerStyle } from '@/model/Layer';

import { restyleWordsForAnotherSize } from './groundRoom';
import { documentInAnotherSize, planAnotherSize, type GroundFit } from './sameInAnotherSize';
import { isSameIn, linkHavingGiven, linkToGive, linkWithNews, newsFor, type SizeInHand } from './sizeNews';

const part = (name: string, x: number, y: number, width: number, height: number) => createRasterLayer({ id: name, name, width, height, offset: { x, y } });

/** A 1600 × 600 banner: words on the left with a button under them, a product on the right, a logo in a corner. */
const banner = () => ({
  ...createBlankDocument(1600, 600, 'Banner'),
  layers: [
    part('ground', 0, 0, 1600, 600), part('headline', 120, 190, 640, 120), part('button', 120, 380, 240, 80), part('words', 150, 400, 180, 40),
    part('product', 960, 90, 420, 420), part('logo', 1440, 30, 120, 50),
  ],
});

function inSize(width: number, height: number, ground: GroundFit = 'cover', from = banner()) {
  const plan = planAnotherSize(from, { width, height }, ground, layerDocumentBounds);
  const next = documentInAnotherSize(from, { width, height }, plan);
  return { plan, box: Object.fromEntries(next.layers.map((layer) => [layer.id, layerDocumentBounds(layer)])) };
}

describe('the same picture in another size', () => {
  it.each([[1080, 1080], [1080, 1350], [1080, 1920], [1920, 1080], [728, 90]])('keeps everything whole, apart and in proportion at %i × %i', (width, height) => {
    const { box } = inSize(width, height);
    const { ground, ...rest } = box;
    expect(ground!.x <= 0 && ground!.y <= 0 && ground!.x + ground!.w >= width - 0.01 && ground!.y + ground!.h >= height - 0.01).toBe(true);
    for (const layer of banner().layers.slice(1)) {
      const { h, w, x, y } = rest[layer.id]!;
      expect(w / h).toBeCloseTo(layer.size.w / layer.size.h, 3);
      expect(x >= 0 && y >= 0 && x + w <= width && y + h <= height, layer.id).toBe(true);
    }
    const apart = (a: string, b: string) => { const p = rest[a]!, q = rest[b]!; return p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y; };
    for (const [a, b] of [['headline', 'product'], ['headline', 'logo'], ['product', 'logo'], ['button', 'product'], ['headline', 'button']] as const) expect(apart(a, b), a + ' ' + b).toBe(true);
    // The words stay on their button, and the logo in its corner.
    expect(rest.words!.x > rest.button!.x && rest.words!.y > rest.button!.y).toBe(true);
    expect(width - rest.logo!.x - rest.logo!.w).toBeLessThan(width * 0.1);
    expect(rest.logo!.y).toBeLessThan(height * 0.1);
  });

  it.each([['cover', 1080, 1920], ['cover', 1080, 1080], ['stretch', 1200, 628]] as const)('leaves the patch over what was taken out of the photo where it covers it (%s, %i × %i)', (fit, width, height) => {
    const photo = { ...createBlankDocument(6000, 4000, 'Mug'), layers: [part('photo', 0, 0, 6000, 4000), { ...part('patch', 3100, 2500, 2392, 984), name: MARK_REMOVAL_LAYER_NAME }] };
    const { box, plan } = inSize(width, height, fit, photo), { patch, photo: whole } = box;
    expect(plan.bare).toBe(true);
    expect([(patch!.x - whole!.x) / whole!.w, (patch!.y - whole!.y) / whole!.h, patch!.w / whole!.w, patch!.h / whole!.h].map((share) => share.toFixed(4))).toEqual([3100 / 6000, 2500 / 4000, 2392 / 6000, 984 / 4000].map((share) => share.toFixed(4)));
  });

  it('stands a banner’s words over its product in a story, and beside it again in a banner', () => {
    const story = inSize(1080, 1920).box;
    expect(story.headline!.y).toBeLessThan(story.product!.y);
    expect(story.headline!.w).toBeGreaterThan(800);
    const tall = { ...banner(), width: 1080, height: 1920, layers: [
      part('ground', 0, 0, 1080, 1920), part('headline', 100, 200, 880, 200), part('product', 140, 560, 800, 800), part('button', 340, 1500, 400, 120)] };
    const wide = inSize(1600, 600, 'cover', tall).box;
    expect(wide.headline!.x + wide.headline!.w).toBeLessThan(wide.product!.x);
    expect(wide.button!.y).toBeGreaterThan(wide.headline!.y + wide.headline!.h);
  });

  it.each([[1080, 1350], [2550, 3300], [2480, 3508]])('keeps a tall poster with a logo in its order, and large, at %i × %i', (width, height) => {
    const poster = { ...createBlankDocument(1080, 1920, 'Poster'), layers: [
      part('ground', 0, 0, 1080, 1920), part('logo', 70, 70, 300, 74), part('headline', 80, 250, 900, 340), part('product', 220, 760, 640, 800), part('button', 280, 1700, 520, 130)] };
    const { headline, product, button } = inSize(width, height, 'cover', poster).box;
    expect(headline!.y + headline!.h).toBeLessThan(product!.y);
    expect(product!.y + product!.h).toBeLessThan(button!.y);
    expect(button!.y + button!.h - headline!.y).toBeGreaterThan(0.7 * height);
  });

  it.each([[380, 380], [410, 410], [200, 500]])('leaves room between a band of %i at the top and one of %i at the foot in a wide canvas', (head, foot) => {
    const strip = (name: string, y: number, height: number) => ({ ...part(name, 0, y, 1000, height), sourceSize: { w: 1, h: 1 } });
    const sheet = { ...createBlankDocument(1000, 1000, 'Sheet'), layers: [part('ground', 0, 0, 1000, 1000), strip('head', 0, head), strip('foot', 1000 - foot, foot), part('words', 100, head + 20, 700, 960 - head - foot)] };
    const { box, plan } = inSize(1600, 600, 'cover', sheet);
    expect(plan.maps.get('words')!.a).toBeGreaterThan(0.6 * 0.5);
    expect(box.words!.y).toBeGreaterThan(box.head!.h);
    expect(box.words!.y + box.words!.h).toBeLessThan(box.foot!.y);
  });

  it('changes nothing but the size in a canvas of the same shape', () => {
    const { box } = inSize(3200, 1200);
    for (const layer of banner().layers) {
      expect(box[layer.id]!.x).toBeCloseTo(layer.offset.x * 2, 1);
      expect(box[layer.id]!.w).toBeCloseTo(layer.size.w * 2, 1);
    }
  });

  it.each([[1080, 1080], [1080, 1920], [1600, 600]])('keeps words off the thing in a photo, and the thing in it, at %i × %i', (width, height) => {
    const words = { ...part('words', 100, 420, 560, 300), text: createTextContent(1500, 1000) };
    const photo = { ...createBlankDocument(1500, 1000, 'Photo'), layers: [part('photo', 0, 0, 1500, 1000), words] };
    // A dark plate on a light table, right of the middle and with table over it.
    const data = Uint8Array.from({ length: 60 * 40 * 4 }, (_, at) => (at % 4 === 3 ? 255 : Math.hypot((at >> 2) % 60 - 40, Math.floor((at >> 2) / 60) - 24) < 11 ? 40 : 210));
    const plan = planAnotherSize(photo, { width, height }, 'cover', layerDocumentBounds, { width: 60, height: 40, data, front: null, edge: null });
    const { a, e, f } = plan.maps.get('photo')!, box = layerDocumentBounds(documentInAnotherSize(photo, { width, height }, plan).layers[1]!);
    const x = 1000 * a + e, y = 600 * a + f;
    expect(Math.hypot(Math.max(0, box.x - x, x - box.x - box.w), Math.max(0, box.y - y, y - box.y - box.h))).toBeGreaterThan(235 * a);
    expect(x > 0.25 * width && x < 0.85 * width).toBe(true);
    expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= width && box.y + box.h <= height).toBe(true);
  });

  it('shows a photo whole with room to fill, or covering the size', () => {
    const photo = { ...createBlankDocument(1200, 800, 'Photo'), layers: [part('photo', 0, 0, 1200, 800)] };
    const whole = inSize(1080, 1080, 'whole', photo);
    expect([whole.box.photo, whole.plan.needsFill]).toEqual([{ x: 0, y: 180, w: 1080, h: 720 }, true]);
    expect(inSize(1080, 1080, 'cover', photo).plan.needsFill).toBe(false);
  });

  it('moves auto-placed words off a face onto calm ground with photo-tinted shade, while keeping hand-moved words in place', () => {
    const autoWords = { ...part('auto-words', 420, 380, 560, 180), text: { ...createTextContent(1500, 1000), color: '#ffffff', content: 'AUTUMN' } };
    const photo = { ...createBlankDocument(1500, 1000, 'Portrait'), layers: [part('photo', 0, 0, 1500, 1000), autoWords] };
    // Warm terracotta photo with a face occupying the center-right.
    const w = 120, h = 80;
    const data = Uint8Array.from({ length: w * h * 4 }, (_, at) => {
      const ch = at % 4;
      if (ch === 3) return 255;
      const px = (at >> 2) % w;
      // Add light-dark speckles on the left so a soft shade is needed behind white letters.
      const speck = px < 50 && ((at >> 2) % 3 === 0) ? 45 : 0;
      return ch === 0 ? Math.min(255, 165 + speck) : ch === 1 ? Math.min(255, 110 + speck) : Math.min(255, 92 + speck);
    });
    const face = { x: 650, y: 180, w: 420, h: 520 };
    const calm = withFindings(readCalmMap({ width: w, height: h, data }, photo), { faces: [face] });
    const look = { width: w, height: h, data, front: null, edge: null, calm };

    const plan = planAnotherSize(photo, { width: 1600, height: 600 }, 'cover', layerDocumentBounds, look, face);
    const styled = restyleWordsForAnotherSize(documentInAnotherSize(photo, { width: 1600, height: 600 }, plan), plan.maps, plan.ground, calm);
    const placedLayer = styled.layers[1]!;
    const placedBox = layerDocumentBounds(placedLayer);
    const photoMap = plan.maps.get('photo')!;
    const faceInBanner = { x: face.x * photoMap.a + photoMap.e, y: face.y * photoMap.d + photoMap.f, w: face.w * photoMap.a, h: face.h * photoMap.d };
    const overlapsFace = placedBox.x < faceInBanner.x + faceInBanner.w && placedBox.x + placedBox.w > faceInBanner.x
      && placedBox.y < faceInBanner.y + faceInBanner.h && placedBox.y + placedBox.h > faceInBanner.y;
    expect(overlapsFace).toBe(false);
    const readable = readableTextOf(placedLayer.styles);
    if (readable) expect(readable.color).toMatch(/^#[0-9a-f]{6}$/i);

    // Words moved by hand keep their relative place instead of relocating across the banner, and revert on Undo.
    const handWords = { ...part('hand-words', 560, 420, 400, 140), text: { ...createTextContent(1500, 1000), color: '#ffffff', content: 'FIXED' } };
    markTextMovedByHand(handWords.id, { x: 100, y: 100 });
    expect(isTextMovedByHand(handWords.id, handWords.offset)).toBe(true);
    expect(isTextMovedByHand(handWords.id, { x: 100, y: 100 })).toBe(false);
    const handDoc = { ...createBlankDocument(1500, 1000, 'Hand'), layers: [part('photo', 0, 0, 1500, 1000), handWords] };
    const handPlan = planAnotherSize(handDoc, { width: 1600, height: 600 }, 'cover', layerDocumentBounds, look, face);
    const handBox = layerDocumentBounds(documentInAnotherSize(handDoc, { width: 1600, height: 600 }, handPlan).layers[1]!);
    expect(Math.abs((handBox.x + handBox.w / 2) / 1600 - (560 + 200) / 1500)).toBeLessThan(0.12);

    // Sibling text layers inside a group receive one coherent ink; masked text skips color changes.
    const group = createGroupLayer({ id: 'words-group', name: 'Words', width: 1500, height: 1000 });
    const title = { ...part('g-title', 60, 60, 400, 90), parentId: group.id, text: { ...createTextContent(1500, 1000), color: '#ffffff', content: 'TITLE' } };
    const sub = { ...part('g-sub', 60, 160, 320, 50), parentId: group.id, text: { ...createTextContent(1500, 1000), color: '#ffffff', content: 'Subtitle' } };
    const masked = { ...part('masked-text', 60, 300, 320, 60), hasMask: true, text: { ...createTextContent(1500, 1000), color: '#ffffff', content: 'MASKED' } };
    const lightData = Uint8Array.from({ length: w * h * 4 }, (_, at) => (at % 4 === 3 ? 255 : 242));
    const lightCalm = readCalmMap({ width: w, height: h, data: lightData }, photo);
    const groupedDoc = { ...createBlankDocument(1500, 1000, 'Group'), layers: [part('photo', 0, 0, 1500, 1000), group, title, sub, masked] };
    const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    const restyled = restyleWordsForAnotherSize(
      groupedDoc,
      new Map([['photo', identity], ['g-title', identity], ['g-sub', identity], ['masked-text', identity]]),
      new Set(['photo']),
      lightCalm,
    );
    expect(restyled.layers[2]!.text!.color).toBe(restyled.layers[3]!.text!.color);
    expect(restyled.layers[2]!.text!.color).not.toBe('#ffffff');
    expect(restyled.layers[4]!.text!.color).toBe('#ffffff');
  });

  it('refits legacy 2-style readable shadows when saved text color or size changes', () => {
    const before = { color: '#ffffff', fontSize: 100 };
    const legacyStyles: LayerStyle[] = [
      { id: 's1', type: 'outer-glow', enabled: true, params: { color: '#000000', opacity: 0.45, size: 24, readable: 50 } },
      { id: 's2', type: 'drop-shadow', enabled: true, params: { color: '#000000', opacity: 0.5, distance: 2, angle: 90, size: 14, readable: 50 } },
    ];
    const refitted = refitReadableText(legacyStyles, before, { color: '#000000', fontSize: 200 }, 1);
    expect(refitted[0]!.params.color).toBe('#ffffff');
    expect(refitted[1]!.params.color).toBe('#ffffff');
    expect(refitted[0]!.params.size).toBe(48);
    expect(refitted[1]!.params.size).toBe(29);
  });
});

describe('two sizes of one picture', () => {
  const pixels = () => ({ picture: '', mask: '' });
  const inHand = (document: Document): SizeInHand => ({ document, link: document.sizeLink!, pixels });
  const say = (document: Document, content: string): Document => ({ ...document, layers: document.layers.map((layer) => ({ ...layer, text: { ...layer.text!, content } })) });
  const heard = (a: Document, b: Document) => [newsFor(inHand(a), inHand(b)), newsFor(inHand(b), inHand(a))].map((news) => news.map(({ kind }) => kind));

  it('hears of each change once, of a date that comes back too, and never takes one side where both were changed', () => {
    const words = { ...part('date', 0, 0, 400, 80), text: { ...createTextContent(400, 80), content: '21 June' } };
    let poster: Document = { ...createBlankDocument(800, 1200, 'Poster'), layers: [words] };
    poster = { ...poster, sizeLink: linkToGive(poster, pixels, { family: 'family', size: 'poster' }) };
    let square: Document = { ...poster, id: 'square', height: 800, sizeLink: { ...poster.sizeLink!, size: 'square' } };
    expect(heard(poster, square)).toEqual([[], []]);
    for (const date of ['28 June', '21 June', '28 June']) {
      poster = say(poster, date);
      expect(heard(poster, square)).toEqual([['part'], []]);
      const after = say(square, date), giver = inHand(poster), before = inHand(square);
      square = { ...after, sizeLink: linkWithNews(giver, before, inHand(after), newsFor(giver, before)) };
      poster = { ...poster, sizeLink: linkHavingGiven(giver) };
      expect(heard(poster, square)).toEqual([[], []]);
    }
    square = say(square, '5 July');
    expect(heard(poster, square)).toEqual([[], ['part']]);
    poster = say(poster, '12 July');
    expect(heard(poster, square)).toEqual([['both'], ['both']]);
    // Asked about and left as each has it: both are quiet until the poster changes again.
    const giver = inHand(poster), mine = inHand(square);
    square = { ...square, sizeLink: linkWithNews(giver, mine, mine, [], newsFor(giver, mine)) };
    poster = { ...poster, sizeLink: linkHavingGiven(giver) };
    expect(heard(poster, square)).toEqual([[], []]);
    expect(heard(say(poster, '19 July'), square)).toEqual([['both'], []]);
    // A line taken out of the poster is not taken from the square, where a person had written another date.
    expect(newsFor(inHand({ ...poster, layers: [] }), inHand(square))).toMatchObject([{ kind: 'gone', changedHere: true }]);
    // The date the square had kept to itself, and now chosen for all, is no longer its own only.
    expect(isSameIn(inHand(poster), inHand(square), 'date', null)).toBe(false);
    const given = { ...square, sizeLink: linkHavingGiven(inHand(square), () => true) };
    expect(heard(given, poster)).toEqual([['part'], []]);
    // It stays a person's own also once it was given: the others may have been undone since.
    expect(newsFor(inHand({ ...poster, layers: [] }), inHand(given))).toMatchObject([{ kind: 'gone', changedHere: true }]);
  });
});
