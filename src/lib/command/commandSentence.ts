import { COMMAND_PHRASES, commandAliasKeywords, commandAliasTitle } from './commandAliases';
import type { PaletteCommand } from './commandPaletteCore';
import { normalizeMindGerundV1, stripConversationalEdgesV1, stripRequestReason } from './requestNormalizer';
import { PHOTO_REGIONS } from './searchWords';
import { readSpokenShape } from './spokenNumbers';
import { searchPhraseKey, searchPhraseTargets } from './searchWishes';
import { LIMITS, commandCertainty, offerWithLearned, surelyMeansACommand } from './learned/learnedCommands';

/**
 * Which commands a sentence names. The words belong to the commands: titles, menu keywords, `commandAliases` and
 * `searchWords`, read into one table. This file knows only how a sentence is built (what is politeness, a reason, a
 * verb, a place, an amount), so a command is taught a new word in those tables, never by a pattern here.
 */

const sets = (groups: Readonly<Record<string, string>>): ReadonlyMap<string, string> =>
  new Map(Object.entries(groups).flatMap(([base, words]) => words.split('|').map(word => [word, base] as const)));

/** One spelling for the verbs, places and directions that mean the same in any sentence. */
const SAME_WORD = sets({
  remove: 'delete|erase|eliminate', add: 'insert|place|put', show: 'display|see|view', hide: 'close|conceal', rotate: 'turn|spin', flip: 'mirror',
  duplicate: 'copy|clone', grow: 'enlarge|expand|bigger|larger', shrink: 'smaller|contract|reduce', soften: 'softer|soft', feather: 'feathered', lock: 'protect', rename: 'name|call',
  center: 'middle|centre', top: 'upper', bottom: 'lower', horizontal: 'horizontally|sideways', vertical: 'vertically', cw: 'clockwise', ccw: 'counterclockwise|anticlockwise',
  select: 'selected|selection|choose|pick', bring: 'send', setting: 'preference', text: 'letter|lettering|type|writing', edge: 'rim', invert: 'inverse',
  '90°': 'quarter', square: '1:1',
});
/** Said in two or three words, rewritten before the words are counted. */
const SAID_LONGER: readonly (readonly [RegExp, string])[] = [
  [/\b(?:get rid of|take away|take off|clear away)\b/gu, 'remove'],
  [/\b(?:take|cut) ((?:\S+ ){1,4}?)(?:out of|off|away from) /gu, 'subtract $1from '],
  [/\bturn off\b/gu, 'hide'], [/\bturn on\b/gu, 'show'],
  [/\b(?:left to right|side to side)\b/gu, 'horizontal'], [/\b(?:top to bottom|up and down)\b/gu, 'vertical'],
  [/\b(?:all the way )?to the (front|back)\b/gu, 'to $1'],
  [/\b(\d+(?:\.\d+)?) ?(?:degrees?|deg)\b/gu, '$1°'], [/\b((?:rotate|turn) (?:\w+ )?by \d+)$/gu, '$1°'],
  [/([\d.]+) (?:px|pixels?|cm|mm|inch(?:es)?|kb|mb|percent|stops?|levels|colors)(?: (?:wide|high|tall|across))?\b|([\d.]+) (?:wide|high|tall|across)\b/gu, '$1$2'],
  [/\b(\d+) ?(?:by|x|×|to|\/) ?(\d+)\b/gu, '$1:$2'],
  [/\b(rotate|turn|flip)\b(.*?)\b(?:to the )?right\b/gu, '$1$2 cw'], [/\b(rotate|turn|flip)\b(.*?)\b(?:to the )?left\b/gu, '$1$2 ccw'],
];
/** Openings only a button may read past: elsewhere "thanks, that looks great" keeps a picture and "if the sky is gray, …" is a condition. */
const ASKING = /^(?:(?:thank you|thanks)[\s,!.]+(?:and |but )?|(?:please )?let me |(?:if|when) [^,]+, |help me(?: to)? )/u;
const FORBIDS = /^(?:(?:no|nope),? )?(?:don'?t|do not|never|not|no|without)\b/u;
/** Asks to be told something; "which photos are open" and "what are the shortcuts" may still name a list of the app. */
const QUESTION = /^(?:did|does|do|is|are|was|were|has|have|who|why|when|where|how)\b/u;
/** "Leave the sky as it is", but "keep this selection for later" is a job. */
const REFUSES = /^(?:stop|leave|keep)\b/u;
/** "Make a new one" is about the picture Ask made last. */
const ONE_MORE = /\b(?:another|new|better|different|second|next)(?: (?:one|picture|image|photo|shot|try))?$/u;
const FILE_NAME = /_|\.(?:jpe?g|png|webp|heic|gif|tiff?|psd|pdf)\b/u;
/** Nobody gives an order this way; `asksForNoChange` reads the questions Ask answers. */
const TELLS = /^(?:i|we|you|he|she|they|it|there|my|what|who|why|when|where|which|how|is|are|was|were|do|does|did|has|have|should)\b|\b(?:is|are|was|were|has|had|came|went|looks|looked|turned|worked)\b/u;
/** Sending a photo to people or places is no command's job, whatever file the words name. */
const SENDS = /^(?:send(?! .*\b(?:layers?|back|backwards?|behind)\b)|post|share|mail|email|upload|publish|order|buy|call|tell|play|record|translate|book)\b/u;
const EMPTY = new Set(('a|an|the|this|that|these|those|my|our|your|his|her|its|it|them|me|i|you|to|of|for|in|on|at|from|with|and|or|by|as|into|onto|over|like|some|so|very|really|bit|little|lot|just|please|now|again|too|also|then|'
  + 'make|get|do|have|give|want|need|let|look|looks|photo|image|picture|pic|photos|images|pictures|shot|another|better|one|thing|around|exactly|nice|nicely|way|using|use|tool|command|apply|here|there|side|part|whole|entire').split('|'));
/** What a command works on. Said and missing from the command, or the other way round, it is a different command. */
const WORKS_ON = new Set(['app', 'layer', 'select', 'mask', 'text', 'guide', 'panel', 'group', 'canvas', 'color', 'background']);
/** Where or which way: left out, it is another command ("left" and "right", "to the front" and "one step forward"). */
const PLACES = new Set(['left', 'right', 'top', 'bottom', 'center', 'cw', 'ccw', 'horizontal', 'vertical', 'front', 'back', 'up', 'down', 'forward', 'backward', 'corner', 'below', 'above', 'behind']);
/** What to do, without a word of what to do it to. */
const VERBS = new Set(['remove', 'add', 'show', 'hide', 'rotate', 'flip', 'duplicate', 'grow', 'shrink', 'soften', 'lock', 'rename', 'select', 'bring', 'move', 'change', 'fix', 'open', 'find', 'flatten', 'draw', 'fill', 'fit', 'save', 'set', 'paint', 'cut', 'crop', 'blur', 'sharpen', 'clean', 'group', 'invert', 'center', 'merge', 'paste', 'pick', 'try', 'wait', 'stop']);
const COLORS = /^(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gray)$/u;
const SCALE = new Set(['px', 'pixel', 'percent', 'cm', 'mm', 'inch', 'point', 'stop', 'level', 'radius', 'kb', 'mb', 'wide', 'high', 'tall']);

const PHOTO_THINGS = new Set(PHOTO_REGIONS.flatMap(({ words }) => words));

interface Name { readonly entry: number; readonly words: ReadonlySet<string>; readonly weight: number; /** 1 for the first command a phrase is written under, less for the others. */ readonly trust: number; readonly title: boolean }
interface CommandWords {
  readonly names: readonly Name[];
  readonly namesWith: ReadonlyMap<string, readonly number[]>;
  /** Everything each command is known by, for the words a name leaves open. */
  readonly known: readonly ReadonlySet<string>[];
  readonly all: ReadonlySet<string>;
  /** The numbers in each command's title: 90°, 4:5. */
  readonly titled: readonly (readonly string[])[];
  readonly weightOf: (word: string) => number;
  readonly vocabulary: ReadonlyMap<string, readonly string[]>;
}

const amount = (word: string): boolean => /^#|\d/u.test(word);
const TOKEN = /[\p{L}\p{N}#°:.]*[\p{L}\p{N}°]/gu;
/** The shadows and highlights of a photo are its dark and light parts; one shadow lies under a thing. */
const singular = (word: string): string => (/^(?:shadows|highlights|levels|curves)$/u.test(word) ? word : /(?:ss|us|is|[^s]es)$/u.test(word) || word.length < 4 ? word.replace(/([^s])es$/u, '$1e') : word.replace(/s$/u, ''));

function wordsIn(text: string, isKnown?: (word: string) => boolean): string[] {
  let plain = text.toLowerCase().replace(/[’‘]/gu, "'").replace(/colour/gu, 'color').replace(/gr[ae]y/gu, 'gray');
  for (const [said, meant] of SAID_LONGER) plain = plain.replace(said, meant);
  return (plain.match(TOKEN) ?? []).flatMap(raw => {
    const word = singular(raw);
    if (EMPTY.has(raw) || EMPTY.has(word)) return [];
    const same = SAME_WORD.get(raw) ?? SAME_WORD.get(word);
    if (same) return [same];
    if (!isKnown || isKnown(word)) return [word];
    const base = [/^(.{3,}?)(.)\2(?:ing|ed)$/u, /^(.{3,})(?:ing|ed)$/u].flatMap(ending => {
      const stem = ending.exec(word)?.slice(1).join('');
      return stem ? [stem, `${stem}e`] : [];
    }).map(stem => SAME_WORD.get(stem) ?? stem).find(isKnown);
    return [base ?? word];
  });
}

/** The words of the commands' own names: they hardly change, while the list of commands is a new one after every edit. */
const nameWords = new Map<string, readonly string[]>();
function wordsOfName(text: string): readonly string[] {
  let words = nameWords.get(text);
  if (!words) nameWords.set(text, words = wordsIn(text));
  return words;
}

function readCommandWords(commands: readonly PaletteCommand[]): CommandWords {
  const raw: Omit<Name, 'weight'>[] = [];
  const known = commands.map((command, entry) => {
    const all = new Set<string>();
    const name = (text: string, trust: number, title = false) => {
      const words = new Set(wordsOfName(text));
      // "Find my photos" leaves a bare verb, which would answer to every sentence that begins with it.
      if (words.size > 0 && (title || [...words].some(word => !VERBS.has(word) && !PLACES.has(word) && !COLORS.test(word)))) raw.push({ entry, words, trust, title });
      words.forEach(word => all.add(word));
    };
    // "Move a Thing" without its thing is only "move", which is no name of it.
    name(command.title, 1, wordsOfName(command.title).length >= (command.title.match(TOKEN) ?? []).filter(word => !/^(?:a|an|the|to|in|of|from|on)$/iu.test(word)).length);
    if (/^(?:Apply .+|Go to .+)$/u.test(command.title)) name(command.title.replace(/ (?:Look|FX|Type Style|Panel)$/u, ''), 0.95);
    (COMMAND_PHRASES[commandAliasTitle(command.title)] ?? []).forEach(phrase => name(phrase, 1));
    searchPhraseTargets(searchPhraseKey(command.group, command.title)).forEach(({ phrase, place }) => name(phrase, place === 0 ? 0.98 : 0.8));
    wordsOfName(`${command.keywords ?? ''} ${commandAliasKeywords(command.title) ?? ''}`).forEach(word => all.add(word));
    return all;
  });
  const holders = new Map<string, number>();
  known.forEach(all => all.forEach(word => holders.set(word, (holders.get(word) ?? 0) + 1)));
  const most = Math.log(commands.length + 1);
  const weightOf = (word: string): number => holders.has(word) ? most - Math.log(holders.get(word)!) + 0.5 : UNHEARD;
  const names = raw.map(name => ({ ...name, weight: [...name.words].reduce((sum, word) => sum + weightOf(word), 0) }));
  const namesWith = new Map<string, number[]>();
  names.forEach(({ words }, at) => words.forEach(word => { const list = namesWith.get(word); if (list) list.push(at); else namesWith.set(word, [at]); }));
  const vocabulary = new Map<string, string[]>();
  for (const word of new Set([...holders.keys(), ...SAME_WORD.keys()])) if (word.length > 3) { const list = vocabulary.get(word[0]!); if (list) list.push(word); else vocabulary.set(word[0]!, [word]); }
  return { names, namesWith, known, all: new Set(holders.keys()), titled: commands.map(command => wordsOfName(command.title).filter(amount)), weightOf, vocabulary };
}

const read = new WeakMap<readonly PaletteCommand[], CommandWords>();
function commandWords(commands: readonly PaletteCommand[]): CommandWords {
  let words = read.get(commands);
  if (!words) read.set(commands, words = readCommandWords(commands));
  return words;
}

/** One slip of the finger: a letter more, less or other, or two neighbours swapped. */
function isOneSlip(typed: string, word: string): boolean {
  if (Math.abs(typed.length - word.length) > 1) return false;
  let at = 0;
  while (at < typed.length && typed[at] === word[at]) at += 1;
  const rest = (from: number, to: number) => typed.slice(at + from) === word.slice(at + to);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || typed[at] === word[at + 1] && typed[at + 1] === word[at] && rest(2, 2);
}

/** Another thing, another place or another verb makes it another command. */
const OTHER_THING = 0.72;
/** The thing is among the command's other words, only not in this name. */
const ALSO_KNOWN = 0.9;
/** Half of what is said and half of what the name says must meet; below this the match is a guess, and Ask says so instead. */
const SURE = 0.76;
/** Good enough when no other command comes near it. `scripts/ask-exam` measures what these three let through. */
const LIKELY = 0.64;
const LEAD = 0.2;
const NEARLY_AS_GOOD = 0.94;
/** A word no command knows cannot tell two commands apart; it only says that something is asked besides. */
const UNHEARD = 2.5;

/** The commands a sentence means, likeliest first, at most three; none when they only sound alike. */
export function readCommandSentence(commands: readonly PaletteCommand[], sentence: string): PaletteCommand[] {
  let plain = stripConversationalEdgesV1(sentence);
  for (let before = ''; before !== plain;) { before = plain; plain = stripConversationalEdgesV1(plain.replace(ASKING, '')); }
  plain = readSpokenShape(normalizeMindGerundV1(stripRequestReason(plain)));
  if (wordsIn(plain).length === 0 || FORBIDS.test(plain) || FORBIDS.test(sentence.trim().toLowerCase())) return [];
  // "Where is the crop tool" wants the tool; "where was this taken" wants no button.
  if (QUESTION.test(plain) && !surelyMeansACommand(sentence)) return [];
  if ((REFUSES.test(plain) || ONE_MORE.test(plain) || SENDS.test(plain) || FILE_NAME.test(plain)) && commandCertainty(sentence) < LIMITS.kept) return [];
  return offerWithLearned(commands, sentence, plain, readNamedCommands(commands, plain), TELLS.test(plain));
}

/** The commands these words name in the tables. */
function readNamedCommands(commands: readonly PaletteCommand[], plain: string): PaletteCommand[] {
  if (TELLS.test(plain) && (/^(?:the|this|that)\b/u.test(plain) || !VERBS.has(wordsIn(plain)[0] ?? '')) || plain.length > 160) return [];
  const { names, namesWith, known, all: everyWord, titled, weightOf, vocabulary } = commandWords(commands);
  const isKnown = (word: string) => SAME_WORD.has(word) || everyWord.has(word);
  let slips = 0;
  // A short word is one letter away from many others ("moon", "mood"), so in a sentence it stays as it is.
  const shortSaying = plain.split(' ').length < 3;
  // Slips are mended in the sentence itself, so "roate 90 degrees left" is still a turn to the left when its words are read.
  const mended = plain.replace(TOKEN, raw => {
    const word = singular(raw);
    if (word.length < (shortSaying ? 4 : 5) || EMPTY.has(raw) || EMPTY.has(word) || amount(raw) || SCALE.has(word) || wordsIn(raw, isKnown).some(isKnown)) return raw;
    const meant = vocabulary.get(word[0]!)?.find(candidate => isOneSlip(word, candidate));
    if (meant) slips += 1;
    return meant ?? raw;
  });
  const heardWords = wordsIn(mended, isKnown);
  const amounts = heardWords.filter(amount);
  const said = new Set(heardWords.filter(word => isKnown(word) || !amount(word) && !SCALE.has(word)));
  if (said.size === 0) return [];
  // One thing or person taken out of the photo has Ask's own answer, and that answer decides what else is offered.
  if (heardWords.includes('remove') && PHOTO_THINGS.has(heardWords.at(-1)!)) return [];
  // One word is a request only when it is a command's own title: "undo", but not "wait", "red" or "delete it".
  const alone = said.size === 1 && [...said].every(word => VERBS.has(word) || COLORS.test(word) || slips > 0);
  const verb = heardWords.find(word => !amount(word));
  const all = [...said].reduce((sum, word) => sum + weightOf(word), 0);
  const best = new Map<number, number>();
  for (const at of new Set([...said].flatMap(word => namesWith.get(word) ?? []))) {
    const { entry, words, weight, trust, title } = names[at]!;
    if (alone && (!title || amounts.length > 0) || amounts.length > 0 && titled[entry]!.length > 0 && !titled[entry]!.some(one => amounts.includes(one))) continue;
    let met = 0, near = 0;
    for (const word of said) if (words.has(word)) met += weightOf(word); else if (known[entry]!.has(word)) near += weightOf(word);
    const named = met / weight, heard = (met + near * 0.6) / all;
    // A name of one word ("document") is a weak answer to a sentence that says more.
    let score = trust * 2 * named * heard / (named + heard) * (title || words.size > 1 || said.size === 1 ? 1 : OTHER_THING);
    for (const thing of WORKS_ON) {
      // "Shrink" in the Select menu shrinks the selection, and says so only by where it is.
      const works = words.has(thing) || thing === 'select' && commands[entry]!.group === 'Select';
      if (said.has(thing) !== works) score *= said.has(thing) && known[entry]!.has(thing) ? ALSO_KNOWN : OTHER_THING;
    }
    for (const place of PLACES) if (said.has(place) !== words.has(place)) score *= OTHER_THING;
    if (verb && VERBS.has(verb) && !words.has(verb)) {
      // Taking a thing out of the photo is Ask's own answer; only a command named for just that removal comes first.
      if (verb === 'remove') continue;
      if (!known[entry]!.has(verb)) score *= OTHER_THING;
    }
    if (verb === 'remove' && [...said].some(word => !words.has(word))) continue;
    if (score > (best.get(entry) ?? 0)) best.set(entry, score);
  }
  const ranked = [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const first = ranked[0]?.[1] ?? 0, second = ranked[1]?.[1] ?? 0;
  if (first < SURE && (first < LIKELY || first - second < LEAD)) return [];
  return ranked.filter(([, score]) => score >= first * NEARLY_AS_GOOD).slice(0, 3).map(([entry]) => commands[entry]!);
}

const wordsKnownTo = ({ all }: CommandWords, text: string): string[] => wordsIn(stripConversationalEdgesV1(text), word => SAME_WORD.has(word) || all.has(word));

/** Whether nothing a sentence says is foreign to this command: no word is left that may be a second wish. */
export function commandKnowsEveryWord(commands: readonly PaletteCommand[], command: PaletteCommand, sentence: string): boolean {
  const words = commandWords(commands), known = words.known[commands.indexOf(command)];
  return known !== undefined && wordsKnownTo(words, sentence).every(word => known.has(word));
}

/** Whether a sentence says anything this command is known by. */
export function commandKnowsAWord(commands: readonly PaletteCommand[], command: PaletteCommand, sentence: string): boolean {
  const words = commandWords(commands), known = words.known[commands.indexOf(command)];
  return known !== undefined && wordsKnownTo(words, sentence).some(word => known.has(word));
}

/** Whether a sentence says the command's whole name, in any order: "blur the background" for Background Blur. */
export function saysCommandName(commands: readonly PaletteCommand[], command: PaletteCommand, sentence: string): boolean {
  const words = commandWords(commands), said = wordsKnownTo(words, sentence), name = wordsKnownTo(words, command.title);
  return name.length > 0 && name.every(word => said.includes(word));
}
