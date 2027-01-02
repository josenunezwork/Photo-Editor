/**
 * What may go to Claude while it works on one wish at the Python desk: one list. The sentence before Send is made of it, and every question is held
 * against it. Imports nothing, so that whoever asks Claude outside the window can load it, too.
 */

export interface DeskPictureSize { readonly width: number; readonly height: number }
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
  /** The person's home folder on this Mac, and every other folder that the job touches, by their real paths. */
  readonly places: readonly [home: string, ...others: string[]];
}
/** One piece of a question, by what it is. Of a picture the list asks its size; that nothing else lies in its file is the door's to see to (deskDoor.ts). */
export type DeskPart =
  | { readonly is: 'words' | 'name' | 'layer' | 'made' | 'instructions'; readonly text: string }
  | { readonly is: 'list'; readonly name: string; readonly text: string }
  | { readonly is: 'photo'; readonly name: string; readonly picture: DeskPictureSize }
  | { readonly is: 'view'; readonly picture: DeskPictureSize }
  | { readonly is: 'result'; readonly picture: DeskPictureSize };
type PartOf<K extends DeskPart['is']> = DeskPart & { readonly is: K };

interface Item<K extends DeskPart['is']> {
  /** Null: nothing of it goes this time, and then a question may hold none of it. `short` is empty for what every question has beside it; of a picture it follows “small pictures”. */
  readonly says: (given: DeskGiven) => { readonly short: string; readonly full: string } | null;
  readonly isPicture?: true;
  readonly fits: (part: PartOf<K>, sending: DeskSending) => boolean;
}

/** As large as the desk draws them: one whole photo with its ruler, and two enlarged places side by side. */
const MOST_PHOTO = { long: 1100, short: 1100 }, MOST_VIEW = { long: 3200, short: 1600 };
/** Letters of all findings in one question: the longest program with its prints, twice. */
const MOST_MADE = 60_000;
/** Pictures of results and of steps in one question: twice what the desk shows of four results and of one part of a program. */
const MOST_VIEWS = 40, MOST_OF_A_PHOTO = 8;

/** A name as a person can read it: a disk takes line breaks, signs that turn the text around, and nothing but spaces. */
export const shownName = (name: string): string => name.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\s]+/gu, ' ').trim() || 'a file without a name';
const ofPhotos = ({ photos }: DeskGiven, one: string, more: string): string => (photos.length === 1 ? one : more);
const listed = (all: readonly string[], comma = ''): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')}${comma} and ${all.at(-1)!}`);
/** A place on this Mac names the person. */
function namesPlace(text: string, places: DeskSending['places']): boolean {
  const plain = (words: string): string => words.normalize('NFC').toLowerCase(), home = plain(places[0]).replace(/\/+$/u, ''), user = home.slice(home.lastIndexOf('/') + 1);
  const isIn = (words: string, place: string): boolean => { for (let at = words.indexOf(place); at >= 0; at = words.indexOf(place, at + 1)) if (!/[\p{L}\p{N}_-]/u.test(words.charAt(at + place.length))) return true; return false; };
  // As it is, as in a web address, and with the backslashes of a shell.
  const said = plain(text), ways = [said, said.replaceAll(/%[\da-f]{2}(?:%[\da-f]{2})*/gu, (one) => { try { return plain(decodeURIComponent(one)); } catch { return one; } }), said.replaceAll('\\', '')];
  const all = places.map((place) => plain(place).replace(/^\/private(?=\/)/u, '').replace(/\/+$/u, '')).filter((place) => place !== '');
  return ways.some((words) => all.some((place) => isIn(words, place)) || [...words.matchAll(/(?<![\p{L}\p{N}_./~])~([\p{L}\p{N}_.-]*)\//gu)].some(([, name]) => name === '' || name === user));
}
/**
 * Bytes written as letters: a picture, or anything else, that no check of pictures sees. No sentence, number or name has so many letters without a space. A mask, a
 * row of numbers or a rule that a program prints has: it is all digits, or of a few signs.
 */
const LONG_RUNS = /[\w+/=-]{400,}|(?:[\w+/=-]{40,}\s+){6,}/gu, FEW_SIGNS = 4;
const holdsBytes = (text: string): boolean => (text.match(LONG_RUNS) ?? []).some((run) => !/^[\d\s-]+$/u.test(run) && new Set(run.replaceAll(/\s/gu, '')).size > FEW_SIGNS);

const isSmall = ({ height, width }: DeskPictureSize, { long, short }: typeof MOST_PHOTO): boolean => Math.min(width, height) > 0 && Math.max(width, height) <= long && Math.min(width, height) <= short;

/** In the order of the sentence. A new kind of piece has to say here what the person reads of it. */
const LIST: { readonly [K in DeskPart['is']]: Item<K> } = {
  words: { says: () => ({ short: 'your words', full: 'Your words.' }), fits: ({ text }, { words }) => words.includes(text) || text === words.join('\n') },
  name: {
    says: (to) => ({ short: ofPhotos(to, 'the name of your photo', 'the names of your photos'), full: `${ofPhotos(to, 'The name of your photo', 'The names of your photos')}: ${to.photos.map(({ name }) => shownName(name)).join(', ')}.` }),
    fits: ({ text }, { photos }) => photos.some(({ name }) => name === text),
  },
  layer: {
    says: ({ layers = [], ...to }) => (layers.length === 0 ? null : { short: `the names and words of the layers in ${ofPhotos(to, 'it', 'them')}`, full: `The names of the layers and the words in them: ${layers.map(({ name }) => shownName(name)).join(', ')}.` }),
    fits: ({ text }, { layers = [] }) => layers.some(({ name, words }) => text === name || text === words),
  },
  list: {
    says: ({ lists = [] }) => (lists.length === 0 ? null : { short: lists.length === 1 ? 'your list' : 'your lists', full: `The words of ${lists.length === 1 ? 'your list' : 'your lists'}: ${lists.map(({ name }) => shownName(name)).join(', ')}.` }),
    fits: ({ name, text }, { lists = [] }) => lists.some((one) => one.name === name && one.words.includes(text)),
  },
  made: {
    says: (to) => ({ short: `what its program reads in your ${to.lists?.length ? 'files' : ofPhotos(to, 'photo', 'photos')} and reports back`, full: `What its program reads in your ${to.lists?.length ? 'files' : ofPhotos(to, 'photo', 'photos')} and reports back: the program itself, all that it prints, and what was measured of its result. It can hold sizes, colors and words from your ${ofPhotos(to, 'photo', 'photos')}${to.lists?.length ? ' and lists' : ''}.` }),
    fits: ({ text }, { places }) => !holdsBytes(text) && !namesPlace(text, places),
  },
  photo: {
    isPicture: true,
    says: (to) => ({ short: ofPhotos(to, 'of your photo', 'of your photos'), full: `${ofPhotos(to, 'A small picture of your photo', 'Small pictures of your photos')}. A photo that is no larger than that is seen whole.` }),
    fits: ({ name, picture }, { photos }) => photos.some((one) => one.name === name) && isSmall(picture, MOST_PHOTO),
  },
  view: { isPicture: true, says: (to) => ({ short: ofPhotos(to, 'of places in it close up', 'of places in them close up'), full: 'Pictures of the steps on the way, some of them close up.' }), fits: ({ picture }) => isSmall(picture, MOST_VIEW) },
  result: { isPicture: true, says: () => ({ short: 'of the result', full: 'Pictures of the result, some of them close up.' }), fits: ({ picture }) => isSmall(picture, MOST_VIEW) },
  instructions: { says: () => ({ short: '', full: 'Ask’s own instructions.' }), fits: ({ text }, { instructions = [] }) => instructions.includes(text) },
};
const ITEMS = Object.values(LIST) as readonly Item<DeskPart['is']>[];

/** One sentence: who gets what. */
export function deskSendsShort(given: DeskGiven): string {
  const of = (isPicture: boolean): string[] => ITEMS.flatMap((item) => (Boolean(item.isPicture) === isPicture ? item.says(given)?.short || [] : []));
  return `Claude gets ${listed([...of(false), `small pictures ${listed(of(true))}`], ',')}.`;
}
/** The same in the fewest words, for a person who opens nothing: what is theirs, and who gets it. */
export function deskSendsLine(given: DeskGiven): string {
  const { layers = [], lists = [], photos } = given, isOne = photos.length === 1;
  const what = [
    'your words',
    ...(lists.length ? [lists.length === 1 ? 'your list' : 'your lists'] : []),
    ...(layers.length ? ['the names and words of its layers'] : []),
    isOne ? 'this photo’s name' : `the names of ${String(photos.length)} photos`,
    `pictures of ${isOne ? 'this photo' : `these ${String(photos.length)} photos`} and of the result, some close up at full size`,
  ];
  return `Sends ${listed(what)}, to Claude.`;
}
/** The same list, a line for each. */
export const deskSendsFull = (given: DeskGiven): string => ['Claude gets:', ...ITEMS.flatMap((item) => item.says(given)?.full ?? []), `${ofPhotos(given, 'The photo itself stays', 'The photos themselves stay')} on this Mac.`].join('\n');

/** What in a question is not on the list: the kinds, each piece for itself. Empty: it may go. */
export function notOnList(parts: readonly DeskPart[], sending: DeskSending): readonly string[] {
  let made = 0, photos = 0, views = 0;
  return parts.flatMap((part) => {
    const item = Object.hasOwn(LIST, part.is) ? LIST[part.is] as Item<DeskPart['is']> : null;
    if (part.is === 'made') made += part.text.length; else if (part.is === 'photo') photos += 1; else if (part.is === 'view' || part.is === 'result') views += 1;
    const isTooMuch = part.is === 'made' ? made > MOST_MADE : part.is === 'photo' ? photos > sending.photos.length * MOST_OF_A_PHOTO : (part.is === 'view' || part.is === 'result') && views > MOST_VIEWS;
    return item?.says(sending) && item.fits(part, sending) && !isTooMuch ? [] : [String(part.is)];
  });
}
