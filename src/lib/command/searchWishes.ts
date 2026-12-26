import { commandAliasTitle, commandPhraseTitles } from './commandAliases';
import { NO_COMMAND_FOR, PHOTO_REGIONS, SEARCH_ONLY_PHRASES } from './searchWords';

/** "crop image" is Crop: the last word only says what the command works on. */
export const SUBJECT = / (?:photo|image|picture)$/u;

/** A `SEARCH_ONLY_PHRASES` target as the index spells it: the menu, then the title in the alias table's spelling. */
export function searchPhraseKey(group: string, title: string): string {
  // View toggles swap verbs while on (Hide/Show, Disable/Enable, Single/Two Up, Exit Zen Mode/Zen Mode); the words that open one also find the way out.
  const shown = group === 'View'
    ? title.replace(/^Single$/u, 'Two Up').replace(/^Hide /u, 'Show ').replace(/^Disable /u, 'Enable ').replace(/^Exit Zen Mode$/u, 'Zen Mode')
    : title;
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

/**
 * Common Spanish editing words mapped to English so Spanish searches reuse the English index and notes.
 * Every key is non-English (after stripping accents); ambiguous words ("mas", "mascara", "como") only translate in Spanish context.
 */
const ES_WORDS = new Map('quitar:remove borrar:delete fondo:background blanco:white negro:black recortar:crop cortar:cut pegar:paste cambiar:change tamano:size redimensionar:resize lienzo:canvas girar:rotate voltear:flip espejo:mirror enderezar:straighten brillo:brightness exposicion:exposure desenfocar:blur desenfoque:blur enfocar:sharpen nitidez:sharpen anadir:add pincel:brush borrador:eraser cubo:bucket pintura:paint rellenar:fill capa:layer capas:layers nuevo:new combinar:merge aplanar:flatten deshacer:undo rehacer:redo guardar:save imprimir:print niveles:levels abrir:open oscurecer:darken aclarar:brighten sombra:shadow borde:border menos:less'.split(' ').map((p) => p.split(':') as [string, string]));
const ES_GLUE = new Set('de del el la los las en un una mi mis para por con al'.split(' '));
const TOKEN_WORD = /[\p{L}\p{N}°:]+/gu;
const stripAccents = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Derives English command cognates from Spanish morphology ("saturacion"->"saturation", "exportar"->"export", "texto"->"text"). */
function spanishCognateOf(word: string, knownWords?: ReadonlySet<string>): string | undefined {
  if (!knownWords || knownWords.has(word) || word.length < 4) return undefined;
  const candidates: string[] = [];
  if (word.endsWith('cion')) candidates.push(word.slice(0, -4) + 'tion');
  else if (word.endsWith('dad')) candidates.push(word.slice(0, -3) + 'ty');
  else if (word.endsWith('iar')) candidates.push(word.slice(0, -3) + 'y');
  else if (word.endsWith('ar')) candidates.push(word.slice(0, -2), word.slice(0, -2) + 'e', word.slice(0, -2) + 'ate');
  else if (word.endsWith('ir')) candidates.push(word.slice(0, -2));
  else if (word.endsWith('es') && word.length >= 6) candidates.push(word.slice(0, -2) + 's');
  else if (word.endsWith('as') && word.length >= 5) candidates.push(word.slice(0, -2) + 'es');
  else if (word.length >= 5 && (word.endsWith('e') || word.endsWith('o'))) candidates.push(word.slice(0, -1));
  else if (word === 'imagen') candidates.push('image');
  else if (word === 'foto' || word === 'fotos') candidates.push('ph' + word.slice(1));
  return candidates.find((candidate) => candidate.length >= 4 && knownWords.has(candidate));
}

function spanishWordOf(word: string, knownWords?: ReadonlySet<string>): string | undefined {
  return ES_WORDS.get(word)
    ?? (word.endsWith('s') ? ES_WORDS.get(word.slice(0, -1)) : undefined)
    ?? (word.endsWith('a') ? ES_WORDS.get(word.slice(0, -1) + 'o') : undefined)
    ?? spanishCognateOf(word, knownWords);
}

/** Translates a Spanish query into English words; returns null when no Spanish word appears. */
export function translateSpanishQuery(query: string, knownWords?: ReadonlySet<string>): string | null {
  const rawTokens = query.match(TOKEN_WORD);
  if (!rawTokens || rawTokens.length === 0) return null;
  let hit = false;
  const plain = rawTokens.map(stripAccents);
  // Idiomatic multi-word phrase whose parts do not translate literally.
  const joined = plain.join(' ');
  const tokens = joined.includes('marca de agua')
    ? (hit = true, joined.replace(/\bmarca de agua\b/gu, 'watermark').split(' '))
    : plain;
  const rawAccented = new Set(rawTokens.filter((token) => stripAccents(token) !== token.toLowerCase()).map(stripAccents));
  const translated = tokens.map((token) => {
    const mapped = spanishWordOf(token, knownWords);
    if (mapped !== undefined) {
      hit = true;
      return mapped;
    }
    return token;
  });
  // Context-sensitive Spanish words: "mas" (vs typing "mask"), "mascara" (also English), "como" ("how" vs "as").
  const resolved = translated.flatMap((token, index) => {
    if (token === 'mas' && (rawAccented.has('mas') || tokens.length > 1)) {
      hit = true;
      return ['more'];
    }
    if ((token === 'mascara' || token === 'mascaras') && (rawAccented.has(token) || hit)) {
      hit = true;
      return ['mask'];
    }
    if (token === 'como' && (hit || rawAccented.has('como'))) {
      hit = true;
      return index === 0 ? [] : ['as'];
    }
    return [token];
  });
  if (!hit) return null;
  return resolved
    .filter((token) => !ES_GLUE.has(token))
    .map((token) => (token === 'y' ? 'and' : token))
    .join(' ');
}

const NO_COMMAND_PREFIX = /^(?:make|add|create|do|draw|use|(?:save|export|convert)(?: (?:to|as|in|with))?) /u;
const NO_COMMAND_SUFFIX = / (?:tool|mode)$/u;
const MULTI_PRINT = /\b(?:[2-9]|\d{2,}|two|three|four|several|multiple) (?:(?:photos?|pictures?|images?) )?(?:on|per) (?:(?:one|1) )?page\b/u;

const NO_COMMAND_WORDS: ReadonlyMap<string, { readonly says: string; readonly anywhere: boolean }> = new Map(
  NO_COMMAND_FOR.flatMap(({ says, words, anywhere }) => words.map((phrase) => [phrase, { says, anywhere: anywhere === true }] as const)));

function matchNoCommand(phrase: string): { readonly key: string; readonly says: string } | null {
  if (MULTI_PRINT.test(phrase)) {
    const found = NO_COMMAND_WORDS.get('two on page');
    if (found) return { key: 'two on page', says: found.says };
  }
  const bare = phrase.replace(NO_COMMAND_PREFIX, '').replace(NO_COMMAND_SUFFIX, '');
  for (const candidate of [phrase, bare, bare.replace(SUBJECT, ''), phrase.replace(NO_COMMAND_SUFFIX, '')]) {
    const found = NO_COMMAND_WORDS.get(candidate);
    if (found) return { key: candidate, says: found.says };
  }
  return null;
}

/**
 * The commands a whole search names: as typed first, then without the words that only say it is about this photo, unless
 * the shared table already answers the whole phrase ("make it square" is a crop).
 */
export function plainWordKeys(phrase: string): readonly string[] {
  const exact = SEARCH_PHRASE_KEYS.get(phrase);
  if (exact || commandPhraseTitles(phrase).length > 0) return exact ?? [];
  const bare = phrase.replace(/^(?:make|turn|get|look|draw) /u, '');
  const found = [bare, bare.replace(SUBJECT, ''), bare.replace(/^(?:photo|image|picture) /u, '')]
    .map((words) => SEARCH_PHRASE_KEYS.get(words)).find((keys) => keys !== undefined);
  if (found) return found;
  const missing = matchNoCommand(phrase);
  return missing ? SEARCH_PHRASE_KEYS.get(missing.key) ?? [] : [];
}

const PHRASES_SHORTEST_FIRST = [...SEARCH_PHRASE_KEYS.keys()].sort((a, b) => a.length - b.length);
/** Fewer letters begin too many phrases to guess one. */
const SHORTEST_BEGUN_PHRASE = 4;

/** The commands of the shortest phrase these words begin, so "whiten te" already lists what "whiten teeth" will. */
export function begunPhraseKeys(phrase: string): readonly string[] {
  const bare = phrase.replace(/^(?:make|turn|get) /u, '');
  if (bare.length < SHORTEST_BEGUN_PHRASE) return [];
  const begun = PHRASES_SHORTEST_FIRST.find((known) => known.startsWith(bare));
  return begun === undefined ? [] : SEARCH_PHRASE_KEYS.get(begun) ?? [];
}

/** The menu part of a key for a phrase whose table names a title only. */
export const ANY_MENU = '* > ';

/** What a typed wish leads to when no command is named by it: the commands in the order to try them, and the line that says so. */
export interface Wish { readonly keys: readonly string[]; readonly note: string }

export const CLOSEST = 'No single command for these words. Closest:';
/** Longer than any wish; a pasted paragraph is not read word group by word group on every keystroke. */
const MOST_WORDS = 14;
const REMOVE = /^(?:(?:remove|erase|delete|hide|clean|wipe|clear|edit out|take out|take away|take off|get rid of|photoshop out) )+(.+)$/u;
const RESIZE = /(?:^| )(?:bigger|smaller|larger|taller|shorter|wider|thinner|slimmer|longer|narrower)(?: |$)/u;
/** Words that carry no wish of their own. "More", "less" and "too" do: they turn a word into a request. */
const FILLER = new Set([
  'the', 'a', 'an', 'my', 'this', 'that', 'these', 'it', 'its', 'to', 'of', 'for', 'in', 'on', 'at', 'from', 'with', 'and', 'or', 'by', 'as', 'some', 'so', 'is', 'are',
  'make', 'get', 'turn', 'put', 'do', 'have', 'look', 'looks', 'like', 'want', 'need', 'please', 'how', 'can', 'you', 'i', 'me', 'we', 'very', 'really', 'bit', 'little', 'just',
  'photo', 'image', 'picture', 'pic', 'photos', 'images', 'pictures', 'nice', 'new', 'all', 'none', 'only',
]);
/** Phrases that mean the whole photo; about one thing in it they would lead astray ("make her smile bigger" is no Image Size). */
const WHOLE_PHOTO_ONLY = /^(?:bigger|smaller|larger|better|enlarge|reduce|too big|too small|fix|auto|style|quality|scale|system|hand|grow|smooth|spread|open|close|reset|back|original)$/u;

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
  return matchNoCommand(phrase)?.says ?? null;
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
  return phrase.split(' ').slice(0, MOST_WORDS).filter((word) => word !== '' && !FILLER.has(word) && !/^(?:up|down|out|off|back|add|two|one)$/u.test(word));
}

const REGION_WORDS = new Set(PHOTO_REGIONS.flatMap(({ words }) => words));

/**
 * Reads a whole wish ("make the sky bluer", "remove the cable from the wall"). `phrase` is normalised: no articles, no
 * "please". Order matters: what the app cannot do, then a phrase about a part of the photo, then taking something away,
 * then a change to one part (that part's selection first), then the longest phrase the tables know.
 */
export function readWish(phrase: string, labelKey: LabelKey): Wish | null {
  const words = phrase.split(' ').filter(Boolean);
  if (words.length === 0 || words.length > MOST_WORDS) return null;
  const content = words.filter((word) => !FILLER.has(word));

  const missingWhole = matchNoCommand(phrase);
  if (missingWhole) return { keys: SEARCH_PHRASE_KEYS.get(missingWhole.key) ?? [], note: missingWhole.says };

  for (let length = Math.min(5, words.length); length > 0; length -= 1) {
    for (let at = 0; at + length <= words.length; at += 1) {
      const run = words.slice(at, at + length).join(' ');
      const missing = NO_COMMAND_WORDS.get(run);
      if (missing?.anywhere) return { keys: plainWordKeys(run), note: missing.says };
    }
  }

  const aboutRegion = longestPhrase(words, labelKey, 2, REGION_WORDS);
  if (aboutRegion.length > 0) return { keys: aboutRegion, note: CLOSEST };

  const removed = REMOVE.exec(phrase)?.[1]?.split(' ').filter((word) => !FILLER.has(word)) ?? [];
  if (removed.length > 0) {
    if (removed.includes('background')) return { keys: plainWordKeys('no background'), note: CLOSEST };
    // "Remove the yellow tint" takes away a colour, not a thing.
    const known = removed.map((word) => ['remove ' + word, 'less ' + word].map(phraseKeys).find((keys) => keys.length > 0)).find(Boolean);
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
  const known = longestPhrase(words, labelKey, 2);
  if (known.length > 0) return { keys: known, note: CLOSEST };
  const nearest = longestPhrase(content, labelKey);
  if (content.length > 1 && RESIZE.test(phrase)) return { keys: [...nearest, ...plainWordKeys('reshape')], note: CLOSEST };
  return nearest.length > 0 ? { keys: nearest, note: CLOSEST } : null;
}
