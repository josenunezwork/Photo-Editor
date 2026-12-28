import { commandAliasTitle, commandPhraseTitles } from './commandAliases';
import { NO_COMMAND_FOR, PHOTO_REGIONS, SEARCH_ONLY_PHRASES, SEARCH_ONLY_WISHES, SPANISH_WORDS } from './searchWords';

/** "crop image" is Crop: the last word only says what the command works on. */
export const SUBJECT = / (?:photo|image|picture)s?$/u;

/** A `SEARCH_ONLY_PHRASES` target as the index spells it: the menu, then the title in the alias table's spelling. */
export function searchPhraseKey(group: string, title: string): string {
  // Two Up is titled Single while it is on, and Show Guides Hide Guides; the words that open it also find the way out.
  const shown = group === 'View'
    ? title.replace(/^Single$/u, 'Two Up').replace(/^Hide /u, 'Show ').replace(/^Disable /u, 'Enable ').replace(/^Exit Zen/u, 'Zen') : title;
  return group + ' > ' + commandAliasTitle(shown);
}

/** The same for a target written "Menu > Title". */
function searchPhraseKeyOf(target: string): string {
  const at = target.indexOf(' > ');
  return searchPhraseKey(target.slice(0, at), target.slice(at + 3));
}

const SEARCH_PHRASE_KEYS: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(SEARCH_ONLY_PHRASES).map(([phrase, targets]) => [
  phrase,
  [targets].flat().map(searchPhraseKeyOf),
]));

export const SEARCH_ONLY_WISH_PHRASES: ReadonlySet<string> = new Set(SEARCH_ONLY_WISHES.flatMap(([, phrases]) => phrases));

const PHRASES_OF_KEY = new Map<string, { phrase: string; place: number }[]>();
for (const [phrase, keys] of SEARCH_PHRASE_KEYS) {
  // What the app has no command for, or Search-only wishes, lead Search to a command without teaching Ask.
  if (NO_COMMAND_FOR.some(({ words }) => words.includes(phrase)) || SEARCH_ONLY_WISH_PHRASES.has(phrase)) continue;
  keys.forEach((key, place) => PHRASES_OF_KEY.set(key, [...(PHRASES_OF_KEY.get(key) ?? []), { phrase, place }]));
}

/** The phrases written under one command (`searchPhraseKey`), each with that command's place in the phrase's list. */
export const searchPhraseTargets = (key: string): readonly Readonly<{ phrase: string; place: number }>[] => PHRASES_OF_KEY.get(key) ?? [];

/**
 * The commands a whole search names: as typed first, then without the words that only say it is about this photo, unless
 * the shared table already answers the whole phrase ("make it square" is a crop).
 */
export function plainWordKeys(phrase: string): readonly string[] {
  const exact = SEARCH_PHRASE_KEYS.get(phrase);
  if (exact || commandPhraseTitles(phrase).length > 0) return exact ?? [];
  const bare = phrase.replace(/^(?:make|turn|get|look|draw) /u, '');
  return [bare, bare.replace(SUBJECT, ''), bare.replace(/^(?:photo|image|picture) /u, '')]
    .map((words) => SEARCH_PHRASE_KEYS.get(words)).find((keys) => keys !== undefined) ?? [];
}

const NO_COMMAND_WORDS: ReadonlyMap<string, { readonly says: string; readonly anywhere: boolean }> = new Map(
  NO_COMMAND_FOR.flatMap(({ says, words, anywhere }) => words.map((phrase) => [phrase, { says, anywhere: anywhere === true }] as const)));

/** What the app does comes before what it cannot do: "extract" is on its way to "extract person". */
const PHRASES_SHORTEST_FIRST = [...SEARCH_PHRASE_KEYS.keys()]
  .filter((phrase) => !SEARCH_ONLY_WISH_PHRASES.has(phrase) && (NO_COMMAND_WORDS.get(phrase)?.anywhere ?? true))
  .sort((a, b) => Number(NO_COMMAND_WORDS.has(a)) - Number(NO_COMMAND_WORDS.has(b)) || a.length - b.length);
/** Fewer letters begin too many phrases to guess one. */
const SHORTEST_BEGUN_PHRASE = 4;

/** The commands of the shortest phrase these words begin, so "whiten te" already lists what "whiten teeth" will. */
export function begunPhraseKeys(phrase: string): readonly string[] {
  const bare = phrase.replace(/^(?:make|turn|get) /u, '');
  if (bare.length < SHORTEST_BEGUN_PHRASE) return [];
  const begun = PHRASES_SHORTEST_FIRST.find((known) => known.startsWith(bare));
  return begun === undefined ? [] : SEARCH_PHRASE_KEYS.get(begun) ?? [];
}

const ENGLISH_OF: ReadonlyMap<string, string> = new Map(SPANISH_WORDS.split(' ').map((pair) => pair.split(':') as [string, string]));
/** Also English, or the start of an English word: they do not make a search Spanish. */
const NOT_SURELY_SPANISH = /^(?:mas|como|mascara)$/u;

/** A Spanish search in English ("¿quitar el fondo?" is "remove background"); null when no word of it is surely Spanish. */
export function spanishInEnglish(query: string): string | null {
  let spanish = false;
  const words = (query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}°:]+/gu) ?? []).map((word) => {
    const english = [word, word.replace(/s$/u, ''), word.replace(/as?$/u, 'o')].map((form) => ENGLISH_OF.get(form)).find((known) => known !== undefined);
    spanish ||= !!english && english !== 'and' && !NOT_SURELY_SPANISH.test(word);
    return english ?? word;
  });
  return spanish ? words.filter(Boolean).join(' ') : null;
}

/** The menu part of a key for a phrase whose table names a title only. */
export const ANY_MENU = '* > ';

/** What a typed wish leads to when no command is named by it: the commands in the order to try them, and the line that says so. */
export interface Wish { readonly keys: readonly string[]; readonly note: string }

export const CLOSEST = 'No single command for these words. Closest:';
/** Longer than any wish; a pasted paragraph is not read word group by word group on every keystroke. */
const MOST_WORDS = 14;
const REMOVE = /^(?:(?:remove|erase|delete|hide|clean|wipe|clear|edit out|take out|take away|take off|get rid of|photoshop out) )+(.+)$/u;
const MOVE_THING = /^(?:move|rearrange|reposition) (?!layer\b|layers\b|canvas\b|selection\b|tool\b|guide\b|guides\b|mask\b|crop\b|text\b|hue\b|colors?\b|tone\b|exposure\b|shadows?\b|up\b|down\b|forward\b|backward\b|around\b|to\b|it\b|this\b|that\b)(.+)$/u;
const RESIZE = /(?:^| )(?:bigger|smaller|larger|taller|shorter|wider|thinner|slimmer|longer|narrower)(?: |$)/u;
/** Words that carry no wish of their own. "More", "less" and "too" do: they turn a word into a request. */
const FILLER = new Set([
  'the', 'a', 'an', 'my', 'this', 'that', 'these', 'it', 'its', 'to', 'of', 'for', 'in', 'on', 'at', 'from', 'with', 'and', 'or', 'by', 'as', 'some', 'so', 'is', 'are',
  'make', 'get', 'turn', 'put', 'do', 'have', 'look', 'looks', 'like', 'want', 'need', 'please', 'how', 'can', 'you', 'i', 'me', 'we', 'very', 'really', 'bit', 'little', 'just',
  'photo', 'image', 'picture', 'pic', 'photos', 'images', 'pictures', 'nice', 'new', 'all', 'none', 'only',
]);
/** Phrases that mean the whole photo; about one thing in it they would lead astray ("make her smile bigger" is no Image Size). */
const WHOLE_PHOTO_ONLY = /^(?:bigger|smaller|larger|better|enlarge|reduce|too big|too small|fix|auto|style|quality|scale|system|hand|grow|smooth|spread|open|close|reset|back|original|sign)$/u;

/** The key of the command with this whole label, if there is one. */
export type LabelKey = (label: string) => string | null;

/** "Everything but the person" and "around the bottle" mean the rest of the photo. */
const NOT_THE_SUBJECT = new Set(['but', 'except', 'around', 'behind', 'outside', 'besides']);
const COLOR_NAME = /^(?:red|orange|yellow|green|blue|purple|violet|pink|brown|beige|gold|silver|navy|teal|turquoise|black|white|gray)$/u;

/** "Make the shirt red", "change the wall colour": one thing in the photo gets another colour. */
function asksForAnotherColor(words: readonly string[]): boolean {
  if (words.length < 3) return false;
  const last = words[words.length - 1]!;
  return /^(?:make|turn|paint|change|color)$/u.test(words[0]!) && (COLOR_NAME.test(last) || words[0] === 'change' && last === 'color');
}

function phraseKeys(phrase: string): readonly string[] {
  if (phrase === '' || WHOLE_PHOTO_ONLY.test(phrase)) return [];
  const missing = NO_COMMAND_WORDS.get(phrase);
  if (missing && !missing.anywhere) return [];
  const keys = plainWordKeys(phrase);
  return keys.length > 0 ? keys : commandPhraseTitles(phrase).map((title) => ANY_MENU + title);
}

/** The longest run of words the tables know; of two as long, the first. */
function longestPhrase(words: readonly string[], labelKey: LabelKey, shortest = 1, including: ReadonlySet<string> | null = null): readonly string[] {
  for (let length = words.length; length >= shortest; length -= 1) {
    for (let at = 0; at + length <= words.length; at += 1) {
      const run = words.slice(at, at + length);
      if (including && !run.some((word) => including.has(word))) continue;
      const text = run.join(' ');
      const keys = phraseKeys(text);
      if (keys.length > 0) return keys;
      const label = WHOLE_PHOTO_ONLY.test(text) || FILLER.has(text) ? null : labelKey(text);
      if (label !== null) return [label];
    }
  }
  return [];
}

/** What to say when the words name something the app has no command for; null when it has one, or may have. */
function noCommandLine(phrase: string): string | null {
  const bare = phrase.replace(/^(?:make|add|create|do|draw) /u, '');
  return (NO_COMMAND_WORDS.get(phrase) ?? NO_COMMAND_WORDS.get(bare))?.says ?? null;
}

const twoSteps = (name: string): string => `Two steps: select ${name}, then change it.`;
const SELECT_BACKGROUND = searchPhraseKeyOf('Select > Background');

/** The line above the rows of a phrase the tables know whole ("print", "blur the background"); null when its first command does it all. */
export function phraseNote(phrase: string): string | null {
  return noCommandLine(phrase) ?? (plainWordKeys(phrase)[0] === SELECT_BACKGROUND ? twoSteps('the background') : null);
}

/** A sentence's opening words when the tables know two or more of them: "remove people from the background" is about the people. */
export function openingPhraseKeys(phrase: string): readonly string[] {
  const words = phrase.split(' ').slice(0, MOST_WORDS);
  for (let length = words.length - 1; length > 1; length -= 1) {
    const keys = phraseKeys(words.slice(0, length).join(' '));
    if (keys.length > 0) return keys;
  }
  return [];
}

/** The words of a wish that name something, for a last look at the commands' own words. */
export function wishContent(phrase: string): readonly string[] {
  return phrase.split(' ').slice(0, MOST_WORDS).filter((word) => word !== '' && !FILLER.has(word) && !/^(?:up|down|out|off|back|add|two|one|\d.*)$/u.test(word));
}

const REGION_WORDS = new Set(PHOTO_REGIONS.flatMap(({ words }) => words));
/** What stands on these is no thing to take out: "the shine on her forehead" is a phrase about the forehead. */
const PLACE_WORDS = new Set([...REGION_WORDS, 'face', 'forehead', 'nose', 'skin', 'eyes']);

/** When `words[at..at+length)` lies inside a longer supported phrase (e.g. "before and after video" covers "video"), returns that phrase's keys. */
function supportedPhraseCovering(words: readonly string[], at: number, length: number): readonly string[] | null {
  const end = at + length;
  for (let start = 0; start <= at; start += 1) {
    for (let stop = end; stop <= words.length; stop += 1) {
      if (stop - start <= length) continue;
      const span = words.slice(start, stop).join(' ');
      if (SEARCH_PHRASE_KEYS.has(span) && !NO_COMMAND_WORDS.has(span)) {
        return SEARCH_PHRASE_KEYS.get(span) ?? null;
      }
    }
  }
  return null;
}

/**
 * Reads a whole wish ("make the sky bluer", "remove the cable from the wall"). `phrase` is normalised: no articles, no
 * "please". Order matters: what the app cannot do, then a phrase about a part of the photo, then taking something away,
 * then a change to one part (that part's selection first), then the longest phrase the tables know.
 */
export function readWish(phrase: string, labelKey: LabelKey): Wish | null {
  const words = phrase.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > MOST_WORDS) return null;
  const content = words.filter((word) => !FILLER.has(word));

  for (let length = Math.min(3, words.length); length > 0; length -= 1) {
    for (let at = 0; at + length <= words.length; at += 1) {
      const run = words.slice(at, at + length).join(' ');
      const missing = NO_COMMAND_WORDS.get(run);
      if (missing?.anywhere) {
        const covered = supportedPhraseCovering(words, at, length);
        if (covered) return { keys: covered, note: CLOSEST };
        return { keys: plainWordKeys(run), note: missing.says };
      }
    }
  }

  const aboutRegion = longestPhrase(words, labelKey, 2, PLACE_WORDS);
  if (aboutRegion.length > 0) return { keys: aboutRegion, note: CLOSEST };

  if (MOVE_THING.test(phrase)) return { keys: plainWordKeys('move object'), note: CLOSEST };

  const removed = REMOVE.exec(phrase)?.[1]?.split(' ').filter((word) => !FILLER.has(word)) ?? [];
  if (removed.length > 0) {
    // The background itself, plain or "white"; "the stain from the background" is about the stain.
    if (removed.length < 3 && removed.at(-1) === 'background' && !/ (?:from|in|on|of|off) /u.test(phrase)) return { keys: plainWordKeys('no background'), note: CLOSEST };
    // "Remove the yellow tint" takes away a colour, not a thing; "hide my address" covers it.
    const verbs = phrase.startsWith('hide ') ? ['hide ', 'remove ', 'less '] : ['remove ', 'less '];
    const known = removed.map((word) => verbs.map((verb) => verb + word).map(phraseKeys).find((keys) => keys.length > 0)).find(Boolean);
    return { keys: known ?? plainWordKeys('remove something'), note: CLOSEST };
  }

  const named = PHOTO_REGIONS.find(({ words: names }) => content.some((word) => names.includes(word)));
  const region = named?.select === 'Select > Subject' && words.some((word) => NOT_THE_SUBJECT.has(word))
    ? PHOTO_REGIONS.find(({ select }) => select === 'Select > Background') : named;
  if (region) {
    const rest = content.filter((word) => !REGION_WORDS.has(word));
    const whole = phraseKeys(region.words[0]! + ' ' + rest.join(' '));
    if (whole.length > 0) return { keys: whole, note: CLOSEST };
    if (rest.length === 1 && /^(?:select|choose|pick|grab|isolate)$/u.test(rest[0]!)) return { keys: [searchPhraseKeyOf(region.select)], note: CLOSEST };
    const change = asksForAnotherColor(words) ? plainWordKeys('change color of') : longestPhrase(rest, labelKey);
    if (change.length > 0) return { keys: [searchPhraseKeyOf(region.select), ...change], note: twoSteps(region.name) };
  }

  if (asksForAnotherColor(words)) return { keys: plainWordKeys('change color of'), note: CLOSEST };
  if (content.includes('layer') || content.includes('layers')) {
    const aboutLayer = longestPhrase(content, labelKey, 2);
    if (aboutLayer.length > 0) return { keys: aboutLayer, note: CLOSEST };
  }
  const known = longestPhrase(words, labelKey, 2);
  if (known.length > 0) return { keys: known, note: CLOSEST };
  const nearest = longestPhrase(content, labelKey);
  if (content.length > 1 && RESIZE.test(phrase)) return { keys: [...nearest, ...plainWordKeys('reshape')], note: CLOSEST };
  return nearest.length > 0 ? { keys: nearest, note: CLOSEST } : null;
}
