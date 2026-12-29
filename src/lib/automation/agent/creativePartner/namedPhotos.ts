/**
 * "All the mugs on a white background" names some of a set's photos. The photos' own names are all this device has to
 * tell them by, so what a sentence names is compared with them, and the person is asked before anything is drafted.
 */

export interface NamedPhotos {
  /** The things in the person's words: "mugs", "steel bottles". */
  readonly things: string;
  /** "Everything but the bottles": the wish is for the other photos. */
  readonly except: boolean;
  /** The photos the wish is then for, in the set's order; empty where no name says. */
  readonly ids: readonly string[];
  readonly total: number;
  /** The wish as it is said of them alone, the likeliest reading first: "put them on a white background". */
  readonly said: readonly string[];
}

/** What names no thing in the photos: the photos themselves, their parts and their light. */
const NO_THING = /^(?:photo|image|picture|pic|shot|product|portrait|item|one|thing|stuff|draft|tile|file|tab|rest|other|them|these|those|this|that|it|set|project|lot|batch|time|day|side|edge|corner|background|backdrop|ground|color|colour|shadow|highlight|light|tone|white|black|detail|face|people|person|dark|bright|soft|blurry|new|old|last|first|same|selected|open|whole|bit|little|way)$/iu;
/** Words that end a name: what is to be done with the things, and where. */
const ENDS = /^(?:on|onto|in|into|to|a|an|the|with|without|at|by|from|for|of|so|and|or|but|should|must|get|gets|need|needs|have|has|are|is|be|look|looks|stand|now|please|too|also|more|less|much|very|bit|lot|slightly|brighten|darken|sharpen|crop|white|black|gr[ae]y|red|green|blue|yellow|pink|beige|cream|transparent|square|straight|sharp|bright|dark|warm|cool|[a-z]+er)$/iu;
const LEAD = '(?:\\s+(?:of|the|my|our|these|those))*\\s+';
const QUANTIFIED = new RegExp(`\\b(?:all|every|each|only|just)${LEAD}(?=[a-z])`, 'giu');
const LEFT_OUT = new RegExp(`\\b(?:(?:all|everything|every\\s?one|all of them)\\s+(?:but|except(?:\\s+for)?)|except(?:\\s+for)?|but\\s+not|not)${LEAD}(?=[a-z])`, 'giu');
const PLAIN = /\b(?:the|my|our)\s+(?=[a-z])/giu;

const single = (word: string): string => { const low = word.toLowerCase(); return low.replace(/ies$/u, 'y').replace(/(ss|x|ch|sh)es$/u, '$1').replace(/([^s])s$/u, '$1'); };

function nameAfter(text: string, at: number): readonly string[] {
  const words: string[] = [];
  for (const word of text.slice(at).split(/\s+/u)) {
    const clean = word.replace(/[^\p{L}'’-]/gu, '');
    if (!clean || ENDS.test(clean)) break;
    words.push(clean);
    if (words.length === 3 || clean.length < word.length) break;
  }
  return words;
}

const isNamed = (title: string, things: readonly string[]): boolean => {
  const said = new Set((title.replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2').match(/\p{L}+/gu) ?? []).map(single));
  return things.every(thing => said.has(single(thing)));
};

/** The photos a wish names, which may be all of them; null where the wish names no things. */
export function readNamedPhotos(text: string, photos: readonly { readonly id: string; readonly name: string }[], { chosen = false, besidePhoto = false }: {
  /** The person selected these photos themselves: a name nobody finds is then no reason to ask. */
  readonly chosen?: boolean;
  /** One photo is open: "the leaves" are then in it, unless "all the …" are photos of the project by name. */
  readonly besidePhoto?: boolean;
} = {}): NamedPhotos | null {
  const read = (pattern: RegExp, except: boolean, sure: boolean): NamedPhotos | null => {
    for (const match of text.matchAll(pattern)) {
      const words = nameAfter(text, match.index + match[0].length), head = words.at(-1);
      if (!head || NO_THING.test(single(head))) continue;
      const named = photos.filter(({ name }) => isNamed(name, words));
      if (named.length === photos.length && !except && (besidePhoto || photos.length < 2)) return null;
      if (named.length === 0 && (!sure || chosen || besidePhoto)) continue;
      const ids = (except && named.length > 0 ? photos.filter(photo => !named.includes(photo)) : named).map(({ id }) => id);
      const last = text.slice(match.index).toLowerCase().indexOf(head.toLowerCase(), match[0].length) + head.length;
      const before = text.slice(0, match.index), after = text.slice(match.index + last).replace(/^[\s,:]+/u, ' ').trimEnd(), them = `${before}them${after}`;
      const said = [...(before.trim() ? [] : [`put ${them}`, `make ${them}`]), them, `${before}${after}`.trim().replace(/[,\s]+$/u, '')];
      return { things: words.join(' '), except, ids, total: photos.length, said };
    }
    return null;
  };
  return read(LEFT_OUT, true, true) ?? read(QUANTIFIED, false, true) ?? (besidePhoto ? null : read(PLAIN, false, false));
}

/** What was said to the question which photos are meant; null where it is another wish. */
export function readWhichAnswer(text: string, { things }: NamedPhotos): 'named' | 'all' | 'stop' | null {
  const said = text.trim().toLowerCase().replace(/[.!]+$/u, '');
  if (/^(?:stop|cancel|no|none|never ?mind)$/u.test(said)) return 'stop';
  if (/^(?:all|everything|all (?:of them|photos|the photos|\d+)|every (?:one|photo))$/u.test(said)) return 'all';
  return /^(?:yes|ok(?:ay)?|right|these|those|only (?:these|those|them)|(?:only |just )?(?:these|those|the) \d+)$/u.test(said) || said.replace(/^(?:only |just )?(?:the )?/u, '') === things.toLowerCase() ? 'named' : null;
}
