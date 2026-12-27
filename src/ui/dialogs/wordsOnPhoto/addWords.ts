import { WORDS_ARRANGEMENTS, type WordsWeight } from '@/lib/text/wordsOnPhoto/arrangements';
import { makeWordsOnPhotoGroup } from '@/lib/text/wordsOnPhoto/makeWordsOnPhotoGroup';
import { findWordsPlace, setWords, type WordsOnPhoto } from '@/lib/text/wordsOnPhoto/setWords';
import { findTypefaces } from '@/lib/text/wordsOnPhoto/typefaces';
import type { CutoutGround } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { readPhotoForWords, type PhotoForWords } from './usePhotoForWords';

export interface AddWordsValues {
  readonly title: string;
  readonly second: string;
  readonly small: string;
  readonly arrangement: string;
  readonly weight: WordsWeight;
  /** In percent of the arrangement's own size. */
  readonly size: number;
  readonly color: 'auto' | 'white' | 'black';
  readonly standsOn: CutoutGround;
}

const INKS = { auto: null, white: '#ffffff', black: '#000000' } as const;

/** Layer ▸ Words on Photo with its values given: the words find their place as in the window. Returns why not, or null. */
export async function addWords(document: Document, { arrangement: id, color, second, size, small, standsOn, title, weight }: AddWordsValues): Promise<string | null> {
  const copy: WordsOnPhoto['copy'] = { title, second, small };
  if (!Object.values(copy).some((words) => words.trim())) return 'There are no words: give a title, a second or a small line.';
  const arrangement = WORDS_ARRANGEMENTS.find((each) => each.id === id)!;
  let reading: PhotoForWords | null = null;
  await readPhotoForWords(document, new AbortController().signal, (next) => { reading = next; });
  const calm = (reading as PhotoForWords | null)?.calm ?? null;
  const words: WordsOnPhoto = { calm, copy, photo: { height: document.height, width: document.width }, typefaces: findTypefaces(), weight };
  const place = findWordsPlace(arrangement, words);
  const set = place && setWords(arrangement, words, place, size / 100, INKS[color], standsOn, true);
  const state = useEditorStore.getState();
  if (!set) return 'These words find no place on this photo: give fewer words or a smaller size.';
  if (state.document !== document) return 'The photo changed while the words looked for their place. Run the command again.';
  const { group, textLayers } = makeWordsOnPhotoGroup(document, set);
  state.addTextGroup(group, textLayers, 'Add words on photo');
  return null;
}
