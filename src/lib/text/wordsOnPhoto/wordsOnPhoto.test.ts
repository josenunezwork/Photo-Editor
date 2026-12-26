import { describe, expect, it } from 'vitest';

import { colorContrast } from '@/lib/text/readableText';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { WORDS_ARRANGEMENTS, type WordsArrangement } from './arrangements';
import { faceOverlap, readCalmMap, withFindings } from './calmMap';
import { makeWordsOnPhotoGroup } from './makeWordsOnPhotoGroup';
import { findWordsPlace, reanchorPlace, setWords, type WordsOnPhoto } from './setWords';
import { inkForWords } from './wordsInk';
import { findTypefaces } from './typefaces';

const PHOTO = { width: 1500, height: 1000 };
const hexOf = (gray: number) => `#${gray.toString(16).padStart(2, '0').repeat(3)}`;

/** A photo of nothing but this gray. */
function plain(gray: number) {
  const width = 150, height = 100;
  return readCalmMap({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => (at % 4 === 3 ? 255 : gray)) }, PHOTO);
}

const onPhoto = (title: string, calm = plain(40)): WordsOnPhoto => ({
  copy: { title, second: 'Stoneware from the autumn kiln', small: 'Open until Sunday' }, weight: 'light', photo: PHOTO, calm, typefaces: findTypefaces(() => true),
});

function setAt(arrangement: WordsArrangement, words: WordsOnPhoto, scale = 1, color: string | null = null) {
  const place = findWordsPlace(arrangement, words)!;
  const { parts } = setWords(arrangement, words, place, scale, color)!;
  return { parts, place, title: parts.find(({ part }) => part === 'title')!.text };
}

describe('words on a photo', () => {
  it('makes one word large and a sentence small, and leaves no word alone on the last line', () => {
    const sentence = 'A quiet study of light and stoneware made in one long autumn';
    for (const arrangement of WORDS_ARRANGEMENTS) {
      expect(setAt(arrangement, onPhoto('Still')).title.fontSize).toBeGreaterThanOrEqual(setAt(arrangement, onPhoto(sentence)).title.fontSize);
      for (const title of [sentence, 'Morning Light Festival', 'Extraordinary Botanical Photography']) for (const scale of [1, 1.8]) {
        const { place, title: { content } } = setAt(arrangement, onPhoto(title), scale);
        const lines = content.split('\n');
        expect(lines).toHaveLength(place.lines);
        expect(lines.at(-1)!.split(' ').length).toBeGreaterThan(1);
      }
    }
    const [cover] = WORDS_ARRANGEMENTS;
    expect(setAt(cover!, onPhoto('Still')).title.fontSize).toBeGreaterThan(setAt(cover!, onPhoto(sentence)).title.fontSize * 2);
  });

  it('can be read on any ground: by its color, or with a shade behind it', () => {
    for (const gray of [0, 60, 100, 128, 160, 200, 255]) {
      const words = onPhoto('Morning Light', plain(gray));
      for (const color of [null, '#ffffff', '#000000', '#c0392b']) for (const { readable, text } of setAt(WORDS_ARRANGEMENTS[1]!, words, 1, color).parts) {
        if (!readable) expect(colorContrast(text.color, hexOf(gray))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('stays off somebody in the middle of the photo', () => {
    const side = 100;
    const somebody = Uint8Array.from({ length: side * side }, (_, at) => (at % side >= 38 && at % side < 62 && at >= side * 30 ? 255 : 0));
    const words = onPhoto('Morning Light', withFindings(plain(90), {
      person: { width: side, height: side, alpha: somebody },
      faceMask: { width: side, height: side, alpha: somebody },
    }));
    for (const arrangement of WORDS_ARRANGEMENTS) for (const { box } of setAt(arrangement, words).parts) {
      const isOver = box.x < PHOTO.width * 0.62 && box.x + box.w > PHOTO.width * 0.38 && box.y + box.h > PHOTO.height * 0.3;
      expect(isOver, arrangement.id).toBe(false);
    }
  });

  it('takes the next typeface that is there, and names it', () => {
    expect(findTypefaces((name) => name === 'Georgia').didone.name).toBe('Georgia');
  });

  it('adds live texts in one group, and one Undo takes them all back', () => {
    const photo = createRasterLayer({ name: 'Photo', ...PHOTO });
    const document = createDocument({ name: 'photo', ...PHOTO, layers: [photo] });
    const editor = useEditorStore.getState;
    editor().setDocument(document);
    const words = onPhoto('Morning Light');
    const { group, textLayers } = makeWordsOnPhotoGroup(document, setWords(WORDS_ARRANGEMENTS[0]!, words, findWordsPlace(WORDS_ARRANGEMENTS[0]!, words)!)!);
    expect(editor().addTextGroup(group, textLayers, 'Add words')).toBe(true);
    const inGroup = () => editor().document!.layers.filter((layer) => layer.parentId === group.id && layer.text);
    expect(inGroup()).toHaveLength(3);
    editor().undo();
    expect(editor().document!.layers.map(({ id }) => id)).toEqual([photo.id]);
    editor().redo();
    expect(inGroup()).toHaveLength(3);
  });

  it('keeps enlarged words on the photo and clear of a face', () => {
    const face = { x: PHOTO.width * 0.48, y: PHOTO.height * 0.25, w: PHOTO.width * 0.22, h: PHOTO.height * 0.36 };
    const words = onPhoto('Autumn Light', withFindings(plain(90), { faces: [face] }));
    for (const arrangement of WORDS_ARRANGEMENTS) {
      const place = findWordsPlace(arrangement, words)!;
      const set = setWords(arrangement, words, place, 1.8, null, 'light', true)!;
      expect(set.box.x, arrangement.id).toBeGreaterThanOrEqual(0);
      expect(set.box.y, arrangement.id).toBeGreaterThanOrEqual(0);
      expect(set.box.x + set.box.w, arrangement.id).toBeLessThanOrEqual(PHOTO.width);
      expect(set.box.y + set.box.h, arrangement.id).toBeLessThanOrEqual(PHOTO.height);
      const hitsFace = set.parts.some(({ box }) => box.x < face.x + face.w && box.x + box.w > face.x && box.y < face.y + face.h && box.y + box.h > face.y);
      expect(hitsFace, arrangement.id).toBe(false);
    }
  });

  it('chooses crisp light or dark ink on a cut-out instead of mid-gray and avoids opaque subject pixels', () => {
    const width = 150, height = 100;
    const data = new Uint8ClampedArray(width * height * 4);
    // Opaque subject in the bottom half; top half is transparent cut-out ground.
    for (let y = 55; y < height; y += 1) for (let x = 20; x < 130; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = 40; data[at + 1] = 60; data[at + 2] = 90; data[at + 3] = 255;
    }
    const calm = readCalmMap({ width, height, data }, PHOTO);
    expect(calm.isCutout).toBe(true);
    const words = onPhoto('Studio Mark', calm);
    const place = findWordsPlace(WORDS_ARRANGEMENTS[0]!, words)!;
    const onLight = setWords(WORDS_ARRANGEMENTS[0]!, words, place, 1, null, 'light')!;
    const onDark = setWords(WORDS_ARRANGEMENTS[0]!, words, place, 1, null, 'dark')!;
    expect(onLight.isSeeThrough).toBe(true);
    expect(onLight.parts[0]!.text.color).not.toBe('#767676');
    expect(colorContrast(onLight.parts[0]!.text.color, '#ffffff')).toBeGreaterThanOrEqual(10);
    expect(colorContrast(onDark.parts[0]!.text.color, '#000000')).toBeGreaterThanOrEqual(10);
    expect(onLight.box.y + onLight.box.h).toBeLessThanOrEqual(PHOTO.height * 0.56);
  });

  it('handles narrow photos, emoji, Arabic RTL without broken tracking, and existing text', () => {
    const narrow = { width: 320, height: 1200 };
    const narrowCalm = readCalmMap({ width: 32, height: 120, data: Uint8ClampedArray.from({ length: 32 * 120 * 4 }, (_, at) => (at % 4 === 3 ? 255 : 50)) }, narrow);
    const longNarrow: WordsOnPhoto = {
      copy: { title: 'Extraordinary Botanical Exhibition 🌿', second: 'A very long second line that must wrap cleanly inside a narrow frame', small: 'Open daily until dusk' },
      weight: 'light', photo: narrow, calm: narrowCalm, typefaces: findTypefaces(() => true),
    };
    for (const arrangement of WORDS_ARRANGEMENTS) {
      const place = findWordsPlace(arrangement, longNarrow)!;
      const set = setWords(arrangement, longNarrow, place, 1.4, null, 'light', true)!;
      expect(set.box.x + set.box.w, arrangement.id).toBeLessThanOrEqual(narrow.width + 1);
      expect(set.box.y + set.box.h, arrangement.id).toBeLessThanOrEqual(narrow.height + 1);
    }

    const rtl: WordsOnPhoto = {
      copy: { title: 'ضوء الصباح', second: 'معرض الخزف اليدوي', small: 'أكتوبر ٢٠٢٦' },
      weight: 'light', photo: PHOTO, calm: plain(40), typefaces: findTypefaces(() => true),
    };
    const rtlSet = setAt(WORDS_ARRANGEMENTS[1]!, rtl);
    expect(rtlSet.title.align).toBe('right');
    expect(rtlSet.title.letterSpacing).toBe(0);

    const existingText = { x: 0, y: 0, w: PHOTO.width, h: PHOTO.height * 0.4 };
    const withExisting = onPhoto('Morning Light', readCalmMap({ width: 150, height: 100, data: Uint8ClampedArray.from({ length: 150 * 100 * 4 }, (_, at) => (at % 4 === 3 ? 255 : 40)) }, PHOTO, [existingText]));
    const coverSet = setAt(WORDS_ARRANGEMENTS[0]!, withExisting);
    expect(coverSet.parts[0]!.box.y).toBeGreaterThanOrEqual(PHOTO.height * 0.38);
  });

  it('drags smoothly across thirds, restores on Escape, and re-anchors on release without jumping', () => {
    const words = onPhoto('Morning Light');
    const arrangement = WORDS_ARRANGEMENTS[1]!;
    const startPlace = findWordsPlace(arrangement, words)!;
    const startSet = setWords(arrangement, words, startPlace, 1)!;
    // Simulate dragging from the left side across 1/3 and 2/3 into the right third.
    const moved = { ...startSet.place, x: startSet.place.x + 0.55 };
    const midSet = setWords(arrangement, words, moved, 1)!;
    expect(midSet.box.x).toBeGreaterThan(startSet.box.x + PHOTO.width * 0.3);
    // Escape restores startSet.place verbatim.
    const cancelled = setWords(arrangement, words, startSet.place, 1)!;
    expect(Math.abs(cancelled.box.x - startSet.box.x)).toBeLessThanOrEqual(1);
    // Re-anchoring on release keeps box position unchanged and anchors right edge for growth.
    const reanchored = reanchorPlace(midSet.place, midSet.box, PHOTO, arrangement.align);
    expect(reanchored.across).toBe(1);
    const settled = setWords(arrangement, words, reanchored, 1)!;
    expect(Math.abs(settled.box.x - midSet.box.x)).toBeLessThanOrEqual(2);
    const grown = setWords(arrangement, words, reanchored, 1.5)!;
    expect(Math.abs((grown.box.x + grown.box.w) - (settled.box.x + settled.box.w))).toBeLessThanOrEqual(4);
  });

  it('keeps multi-face mask gaps open, stops enlargement over subjects, and shades opaque overlaps on cut-outs', () => {
    // Two separate faces on left and right edges leave the center calm.
    const mw = 100, mh = 100;
    const faceAlpha = new Uint8Array(mw * mh);
    for (let y = 20; y < 55; y += 1) {
      for (let x = 5; x < 24; x += 1) faceAlpha[y * mw + x] = 255;
      for (let x = 76; x < 95; x += 1) faceAlpha[y * mw + x] = 255;
    }
    const twoFaceCalm = withFindings(plain(60), { faceMask: { width: mw, height: mh, alpha: faceAlpha } });
    // Center gap between the two faces is clear (not collapsed into one giant face bbox).
    expect(faceOverlap(twoFaceCalm, [{ isSmall: false, lines: [{ x: PHOTO.width * 0.35, y: PHOTO.height * 0.3, w: PHOTO.width * 0.3, h: PHOTO.height * 0.15 }] }])).toBe(0);
    expect(faceOverlap(twoFaceCalm, [{ isSmall: false, lines: [{ x: PHOTO.width * 0.08, y: PHOTO.height * 0.3, w: PHOTO.width * 0.12, h: PHOTO.height * 0.15 }] }])).toBeGreaterThan(0.5);

    // Non-face main subject on the right blocks automatic enlargement from growing over it.
    const subjectAlpha = new Uint8Array(mw * mh);
    for (let y = 0; y < mh; y += 1) for (let x = 52; x < mw; x += 1) subjectAlpha[y * mw + x] = 255;
    const subjectWords = onPhoto('Craft', withFindings(plain(60), { subject: { width: mw, height: mh, alpha: subjectAlpha } }));
    const subjPlace = findWordsPlace(WORDS_ARRANGEMENTS[1]!, subjectWords)!;
    const subjGrown = setWords(WORDS_ARRANGEMENTS[1]!, subjectWords, subjPlace, 1.8, null, 'light', true)!;
    expect(subjGrown.box.x + subjGrown.box.w).toBeLessThanOrEqual(PHOTO.width * 0.56);

    // Cut-out where title is on transparent top and second line overlaps dark opaque pixels gets a shade on part 1.
    const cw = 150, ch = 100;
    const cdata = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 60; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
      const at = (y * cw + x) * 4;
      cdata[at] = 15; cdata[at + 1] = 20; cdata[at + 2] = 35; cdata[at + 3] = 255;
    }
    const cutoutCalm = readCalmMap({ width: cw, height: ch, data: cdata }, PHOTO);
    const inkAuto = inkForWords(cutoutCalm, [
      { isSmall: false, lines: [{ x: 100, y: 100, w: 600, h: 120 }] },
      { isSmall: true, lines: [{ x: 100, y: 700, w: 400, h: 40 }] },
    ], null, 'light');
    expect(inkAuto.shades[0]).toBeNull();
    expect(inkAuto.shades[1]).not.toBeNull();
    const inkChosen = inkForWords(cutoutCalm, [
      { isSmall: false, lines: [{ x: 100, y: 100, w: 600, h: 120 }] },
      { isSmall: true, lines: [{ x: 100, y: 700, w: 400, h: 40 }] },
    ], '#c0392b', 'light');
    expect(inkChosen.shades[0]).toBeNull();
    expect(inkChosen.shades[1]).not.toBeNull();

    // Shop arrangement stacked on an RTL narrow photo uses full width rather than half-width row cap.
    const shop = WORDS_ARRANGEMENTS.find(({ shape }) => shape === 'line')!;
    const narrowPhoto = { width: 320, height: 1000 };
    const narrowShopWords: WordsOnPhoto = {
      copy: { title: 'معرض الخزف اليدوي في الخريف', second: 'فخار مصنوع يدويا', small: 'مفتوح يوميا' },
      weight: 'light', photo: narrowPhoto,
      calm: readCalmMap({ width: 32, height: 100, data: Uint8ClampedArray.from({ length: 32 * 100 * 4 }, (_, at) => (at % 4 === 3 ? 255 : 40)) }, narrowPhoto),
      typefaces: findTypefaces(() => true),
    };
    const narrowShop = setAt(shop, narrowShopWords);
    const shopTitleBox = narrowShop.parts.find(({ part }) => part === 'title')!.box;
    expect(shopTitleBox.w).toBeGreaterThan(narrowPhoto.width * 0.55);
  });
});
