/**
 * What may go to Claude while it works on one wish at the Python desk: one list. The sentence before Send is made of it, and every question is held
 * against it. Imports nothing, so that whoever asks Claude outside the window can load it, too.
 */

/** What goes into a job. `layers`: of a layered file. */
export interface DeskGiven {
  readonly photos: readonly { readonly name: string; readonly width: number; readonly height: number }[];
  readonly lists?: readonly { readonly name: string; readonly words: string }[];
  readonly layers?: readonly { readonly name: string; readonly words?: string }[];
}
export interface DeskSending extends DeskGiven {
  /** The wish, then everything the person said after it. */
  readonly words: readonly string[];
  /** The app's own instructions, letter by letter. */
  readonly instructions?: readonly string[];
}
type Bytes = Uint8Array;
/** One piece of a question, by what it is. */
export type DeskPart =
  | { readonly is: 'words' | 'name' | 'layer' | 'made' | 'instructions'; readonly text: string }
  | { readonly is: 'list'; readonly name: string; readonly text: string }
  | { readonly is: 'photo'; readonly name: string; readonly jpeg: Bytes }
  | { readonly is: 'view' | 'result'; readonly jpeg: Bytes };
type PartOf<K extends DeskPart['is']> = DeskPart & { readonly is: K };

interface Item<K extends DeskPart['is']> {
  /** Null: nothing of it goes this time, and then a question may hold none of it. `short` is empty for what every question has beside it; of a picture it follows “small pictures”. */
  readonly says: (sending: DeskSending) => { readonly short: string; readonly full: string } | null;
  readonly isPicture?: true;
  readonly fits: (part: PartOf<K>, sending: DeskSending) => boolean;
}

/** As large as the desk draws them: one whole photo with its ruler, and two enlarged places side by side. */
const MOST_PHOTO = { long: 1100, short: 1100 }, MOST_VIEW = { long: 3200, short: 1600 }, MOST_MADE = 30_000;

const ofPhotos = ({ photos }: DeskGiven, one: string, more: string): string => (photos.length === 1 ? one : more);
const listed = (all: readonly string[], comma = ''): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')}${comma} and ${all.at(-1)!}`);
/** A place on this Mac names the person, and a picture written as letters would go past the check of pictures. */
const NEVER_IN_WORDS = /\/(?:Users|Volumes|private|var|home)\/|file:\/\/|data:image\//iu;

/** The size that the picture itself says. Null: no plain JPEG, or one that carries more than a picture, such as where it was taken. */
function plainJpegSize(bytes: Bytes): { readonly width: number; readonly height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let size: { readonly width: number; readonly height: number } | null = null;
  for (let at = 2; at + 9 < bytes.length;) {
    const mark = bytes[at + 1]!, length = bytes[at + 2]! * 256 + bytes[at + 3]!;
    // APP1 to APP15 but the color profile, and a comment.
    if (bytes[at] !== 0xff || length < 2 || (mark > 0xe0 && mark <= 0xef && mark !== 0xe2) || mark === 0xfe) return null;
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) size = { height: bytes[at + 5]! * 256 + bytes[at + 6]!, width: bytes[at + 7]! * 256 + bytes[at + 8]! };
    if (mark === 0xda) return size;
    at += 2 + length;
  }
  return null;
}
function isSmall(jpeg: Bytes, { long, short }: typeof MOST_PHOTO): boolean {
  const size = plainJpegSize(jpeg);
  return size !== null && Math.min(size.width, size.height) > 0 && Math.max(size.width, size.height) <= long && Math.min(size.width, size.height) <= short;
}

/** In the order of the sentence. A new kind of piece has to say here what the person reads of it. */
const LIST: { readonly [K in DeskPart['is']]: Item<K> } = {
  words: { says: () => ({ short: 'your words', full: 'Your words.' }), fits: ({ text }, { words }) => words.includes(text) },
  name: {
    says: (to) => ({ short: ofPhotos(to, 'the name of your photo', 'the names of your photos'), full: `${ofPhotos(to, 'The name of your photo', 'The names of your photos')}: ${to.photos.map(({ name }) => name).join(', ')}.` }),
    fits: ({ text }, { photos }) => photos.some(({ name }) => name === text),
  },
  list: {
    says: ({ lists = [] }) => (lists.length === 0 ? null : { short: lists.length === 1 ? 'your list' : 'your lists', full: `The words of ${lists.length === 1 ? 'your list' : 'your lists'}: ${lists.map(({ name }) => name).join(', ')}.` }),
    fits: ({ name, text }, { lists = [] }) => lists.some((one) => one.name === name && one.words.includes(text)),
  },
  layer: {
    says: ({ layers = [] }) => (layers.length === 0 ? null : { short: 'the names and words of its layers', full: `The names of the layers and the words in them: ${layers.map(({ name }) => name).join(', ')}.` }),
    fits: ({ text }, { layers = [] }) => layers.some(({ name, words }) => text === name || text === words),
  },
  made: {
    says: (to) => ({ short: `what the work finds in ${ofPhotos(to, 'it', 'them')}`, full: `What the work finds out on this Mac: the program that Claude wrote, what it printed, and what was measured. It can hold sizes, colors and words from your ${ofPhotos(to, 'photo', 'photos')}${to.lists?.length ? ' and lists' : ''}.` }),
    fits: ({ text }) => text.length <= MOST_MADE && !NEVER_IN_WORDS.test(text),
  },
  photo: {
    isPicture: true,
    says: (to) => ({ short: ofPhotos(to, 'of your photo', 'of your photos'), full: `${ofPhotos(to, 'A small picture of your photo', 'Small pictures of your photos')}. A photo that is no larger than that is seen whole.` }),
    fits: ({ jpeg, name }, { photos }) => photos.some((one) => one.name === name) && isSmall(jpeg, MOST_PHOTO),
  },
  view: { isPicture: true, says: (to) => ({ short: ofPhotos(to, 'of places in it close up', 'of places in them close up'), full: 'Pictures of the steps on the way, some of them close up.' }), fits: ({ jpeg }) => isSmall(jpeg, MOST_VIEW) },
  result: { isPicture: true, says: () => ({ short: 'of the result', full: 'Pictures of the result, some of them close up.' }), fits: ({ jpeg }) => isSmall(jpeg, MOST_VIEW) },
  instructions: { says: () => ({ short: '', full: 'Ask’s own instructions.' }), fits: ({ text }, { instructions = [] }) => instructions.includes(text) },
};
const ITEMS = Object.values(LIST) as readonly Item<DeskPart['is']>[];

/** One sentence: who gets what. */
export function deskSendsShort(given: DeskGiven): string {
  const sending = { ...given, words: [] }, of = (isPicture: boolean): string[] => ITEMS.flatMap((item) => (Boolean(item.isPicture) === isPicture ? item.says(sending)?.short || [] : []));
  return `Claude gets ${listed([...of(false), `small pictures ${listed(of(true))}`], ',')}.`;
}
/** The same list, a line for each. */
export const deskSendsFull = (given: DeskGiven): string => ['Claude gets:', ...ITEMS.flatMap((item) => item.says({ ...given, words: [] })?.full ?? []), `${ofPhotos(given, 'The photo itself stays', 'The photos themselves stay')} on this Mac.`].join('\n');

/** What in a question is not on the list: the kinds, each piece for itself. Empty: it may go. */
export function notOnList(parts: readonly DeskPart[], sending: DeskSending): readonly string[] {
  return parts.flatMap((part) => {
    const item = Object.hasOwn(LIST, part.is) ? LIST[part.is] as Item<DeskPart['is']> : null;
    return item?.says(sending) && item.fits(part, sending) ? [] : [String(part.is)];
  });
}
