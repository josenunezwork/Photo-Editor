import { describe, expect, it } from 'vitest';

import { colorContrast } from '@/lib/text/readableText';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { WORDS_ARRANGEMENTS, type WordsArrangement } from './arrangements';
import { readCalmMap, withPeople } from './calmMap';
import { makeWordsOnPhotoGroup } from './makeWordsOnPhotoGroup';
import { findWordsPlace, setWords, type WordsOnPhoto } from './setWords';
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
    const words = onPhoto('Morning Light', withPeople(plain(90), { side, person: somebody, living: somebody }));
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
});
