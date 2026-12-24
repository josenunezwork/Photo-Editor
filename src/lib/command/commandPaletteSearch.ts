import { commandAliasTitle, commandPhraseTitles, normalizeCommandPhrase } from './commandAliases';
import { commandPaletteSharedNeed } from './commandPaletteCopy';
import {
  KEYWORD_CONNECTOR_TOKENS,
  fuzzyMatch,
  rankPaletteCommands,
  shortcutChord,
  type MatchRange,
  type PaletteCommand,
  type PaletteCommandMatch,
  type PaletteCommandMatchHint,
  type PaletteMatchClass,
} from './commandPalette';

/**
 * What a person typing in Search Commands gets. Ask ranks its editor tools with `rankPaletteCommands`, so a change
 * there changes which tool Ask offers for a sentence; the order of this list is decided here.
 */
export interface PaletteSearchResult {
  matches: PaletteCommandMatch[];
  /** The words searched instead, when the typed ones found nothing and a near spelling did. */
  correctedQuery: string | null;
}

/**
 * How the typed words name a command, best first. Within one tier the order never reads how much of a word is typed,
 * so two rows trade places only when a letter changes how one of them matches (it completes a word, say).
 */
const TIER = {
  /** The whole label. */
  label: 0,
  /** A whole curated phrase, a shortcut, half of a paired label ("contrast"), or the label with its menu ("text tool"). */
  alias: 1,
  /** The label starts with the typed words, the last one complete, then still being typed. */
  prefix: 2,
  /** A tool's other name: "eyedropper", "paint". */
  toolName: 3,
  prefixPartial: 4,
  /** The typed words start words further along the label, or sit in another order. */
  word: 5,
  wordPartial: 6,
  /** Whole words of the command's search keywords, alone or beside label words. */
  keyword: 7,
  /** The start of a keyword; only when nothing above matched. */
  keywordPartial: 8,
  group: 9,
  substring: 10,
  fuzzy: 11,
} as const;
type Tier = (typeof TIER)[keyof typeof TIER];

const WORD = /[\p{L}\p{N}°:]+/gu;
const SPELLINGS: Readonly<Record<string, string>> = {
  centre: 'center', colour: 'color', colours: 'colors', grey: 'gray', greys: 'grays',
};
/** Shorter words have too many neighbours one letter away ("move", "more") to guess at. */
const SHORTEST_CORRECTED_WORD = 4;

/**
 * What a person says of the photo ("too dark", "less yellow"), under the commands that answer it, likeliest first.
 * `plainWordKeys` also reads each with "make" or "turn" before it and "photo" after it, so list the bare words.
 */
const PLAIN_WORDS: ReadonlyArray<readonly [targets: readonly string[], phrases: readonly string[]]> = [
  [['Image > Brightness-Contrast', 'Image > Exposure', 'Image > Levels', 'Image > Curves'], [
    'brighten', 'lighten', 'darken', 'brighter', 'lighter', 'darker', 'too dark', 'too bright', 'too light', 'more light', 'less light',
    'less bright', 'less dark', 'more brightness', 'increase brightness', 'brighten up', 'underexposed', 'overexposed']],
  [['Image > Brightness-Contrast', 'Image > Levels', 'Image > Curves'], [
    'more contrast', 'less contrast', 'increase contrast', 'add contrast', 'reduce contrast', 'washed out', 'looks flat']],
  [['Image > Shadows-Highlights', 'Tools > Dodge / Burn'], [
    'bring out shadows', 'brighten shadows', 'lighten shadows', 'lift shadows', 'dark shadows', 'recover highlights', 'darken highlights', 'blown out', 'backlit', 'recover sky', 'less shine', 'less shiny', 'too shiny', 'too much shine']],
  [['Image > Hue-Saturation', 'Image > Vibrance'], [
    'saturate', 'more color', 'more colorful', 'more saturated', 'more saturation', 'less color', 'less colorful', 'less saturated', 'less saturation', 'too colorful', 'duller']],
  [['Image > Vibrance', 'Image > Hue-Saturation', 'Image > Clarity'], ['pop', 'colors pop', 'more vivid', 'more vibrant', 'brighter colors']],
  [['Image > Black & White', 'Image > Desaturate'], ['black and white', 'into black and white', 'to black and white', 'remove color', 'remove colors', 'no color', 'without color', 'colorless']],
  [['Image > Color Temperature', 'Image > Color Balance', 'Image > Auto White Balance'], [
    'less yellow', 'too yellow', 'more yellow', 'less orange', 'too orange', 'less blue', 'too blue', 'more blue', 'warmer', 'cooler', 'colder', 'too warm', 'too cold', 'too cool']],
  [['Image > Color Balance', 'Image > Selective Color', 'Image > Auto White Balance'], [
    'less green', 'too green', 'more green', 'less red', 'too red', 'more red', 'less pink', 'too pink', 'less purple', 'less magenta']],
  [['Image > Auto Color', 'Image > Auto White Balance'], ['fix color', 'fix colors', 'wrong colors', 'colors look wrong']],
  [['Image > Auto Contrast', 'Image > Auto Levels', 'Image > Auto Color'], ['better', 'look better', 'improve', 'improve photo', 'enhance', 'fix photo', 'fix image', 'fix picture']],
  [['Filter > Sharpen', 'Filter > Unsharp Mask', 'Tools > Blur / Sharpen Brush'], [
    'sharp', 'sharper', 'crisper', 'clearer', 'more sharp', 'blurry', 'too blurry', 'fix blurry', 'less blurry', 'out of focus']],
  // "Blurry" alone complains; "make it blurry" asks.
  [['Filter > Gaussian Blur', 'Tools > Blur / Sharpen Brush'], ['make blurry', 'make photo blurry', 'blurrier', 'more blurry', 'softer', 'too sharp']],
  [['Tools > Blur / Sharpen Brush', 'Filter > Pixelize'], ['blur face', 'blur faces', 'hide face', 'blur part']],
  [['Image > Dehaze'], ['remove haze', 'remove fog', 'less hazy', 'less foggy', 'hazy', 'foggy', 'too hazy']],
  [['Filter > Film Grain'], ['add grain', 'more grain', 'grainier']],
  [['Image > Canvas Size'], [
    'bigger canvas', 'larger canvas', 'smaller canvas', 'wider canvas', 'taller canvas', 'increase canvas', 'increase canvas size', 'extend canvas', 'expand canvas', 'enlarge canvas',
    'resize canvas', 'reduce canvas', 'shrink canvas', 'grow canvas', 'canvas bigger', 'canvas larger', 'canvas smaller', 'canvas wider', 'canvas taller', 'more canvas',
    'more space', 'more room', 'add space', 'add margin', 'add border', 'more space around', 'add space around', 'extend background', 'extend edges']],
  [['Image > Image Size'], ['smaller', 'bigger', 'larger', 'enlarge', 'reduce', 'too big', 'too small', 'increase size', 'image larger', 'change resolution', 'increase resolution', 'higher resolution', 'fewer pixels']],
  [['Tools > Crop'], ['cut edges', 'cut off edges', 'cut off', 'trim edges', 'remove edges', 'crop edges', 'cut down']],
  [['Tool Options > Straighten', 'Image > Rotate Image by Angle'], ['tilted', 'crooked', 'fix crooked', 'less crooked', 'straight', 'not straight', 'slanted', 'level horizon', 'crooked horizon']],
  [['Image > Rotate 90° CW', 'Image > Rotate 90° CCW'], ['sideways', 'on its side']],
  [['Select > Subject', 'Select > Replace Background'], ['cut out person', 'cut out subject', 'cut out object', 'extract person', 'extract subject', 'isolate person', 'isolate subject']],
  [['Select > Replace Background'], ['background white', 'background transparent', 'new background', 'different background', 'clear background', 'no background', 'white backdrop']],
  [['Tools > Healing Brush', 'Edit > Content-Aware Fill', 'Tools > Clone'], [
    'remove something', 'remove thing', 'get rid of something', 'remove spot', 'remove spots', 'remove dust', 'remove scratch', 'remove scratches', 'remove pimple', 'remove pimples', 'remove acne',
    'remove blemish', 'remove blemishes', 'remove wrinkles', 'remove mole', 'remove wires', 'remove stain', 'remove watermark', 'remove text', 'remove shadow', 'fix skin', 'clean up', 'retouch']],
  [['Layer > Add Text Layer', 'Tools > Text'], ['write', 'write on', 'add words', 'add writing', 'add letters', 'put text on', 'text on', 'type on', 'add name', 'add date']],
  [['Tools > Brush', 'Tools > Pencil'], ['draw', 'draw on', 'paint on', 'doodle', 'scribble']],
  [['Tools > Shape'], ['make circle', 'draw line', 'draw circle', 'draw square', 'draw rectangle', 'draw box', 'add box', 'add rectangle']],
  [['File > Place as Layer'], [
    'combine photos', 'combine images', 'combine pictures', 'combine two photos', 'put two photos together', 'add another', 'add another photo', 'add another image', 'add another picture', 'insert photo', 'insert image', 'insert picture', 'overlay photo', 'overlay image']],
  [['File > Export for Web'], [
    'save photo as jpg', 'save photo as jpeg', 'save photo as png', 'save image as jpg', 'save image as png', 'save to computer', 'save to my computer', 'send', 'email', 'post online', 'save for web']],
  [['Edit > Undo'], ['undo last', 'undo that', 'take back', 'oops', 'step back', 'undo mistake']],
  [['File > Revert to Saved', 'View > Show Before and After'], ['reset photo', 'reset image', 'reset picture', 'undo everything', 'undo all', 'remove all edits', 'back to original', 'go back to original']],
  [['View > Show Before and After', 'File > Revert to Saved'], ['original', 'original photo', 'original image', 'see original', 'view original', 'what changed']],
  [['Looks > Browse Looks'], ['old photo', 'old photo look', 'old look', 'old fashioned', 'film look', 'instagram filter']],
  [['View > Fit on Screen'], ['see whole', 'see whole photo', 'see everything', 'show whole photo', 'whole photo', 'zoom all way out']],
];

/**
 * Whole searches for one command that `COMMAND_PHRASES` cannot hold, because Ask reads that table and either answers
 * these words with other tools or leaves them to the engine. Each value is the menu and the registered title.
 */
export const SEARCH_ONLY_PHRASES: Readonly<Record<string, string | readonly string[]>> = {
  ...Object.fromEntries(PLAIN_WORDS.flatMap(([targets, phrases]) => phrases.map((phrase) => [phrase, targets]))),
  download: 'File > Export for Web',
  'zoom to fit': 'View > Fit on Screen',
  ai: 'Window > Ask',
  chat: 'Window > Ask',
  inverse: 'Select > Invert',
  'select inverse': 'Select > Invert',
  'inverse selection': 'Select > Invert',
  'dark mode': 'View > Dark',
  'dark theme': 'View > Dark',
  'night mode': 'View > Dark',
  'light mode': 'View > Light',
  'light theme': 'View > Light',
  // Opacity, blend mode and layer styles are controls inside a panel, so the words lead to that panel.
  layers: 'Window > Go to Layers Panel',
  opacity: 'Window > Go to Layers Panel',
  'layer opacity': 'Window > Go to Layers Panel',
  'blend mode': 'Window > Go to Layers Panel',
  'blend modes': 'Window > Go to Layers Panel',
  'blending mode': 'Window > Go to Layers Panel',
  adjustment: 'Window > Go to Adjust Panel',
  adjustments: 'Window > Go to Adjust Panel',
  'layer style': 'Window > Go to Adjust Panel',
  'layer styles': 'Window > Go to Adjust Panel',
  'layer effects': 'Window > Go to Adjust Panel',
  'quick selection': 'Tools > Magic Wand',
  'quick selection tool': 'Tools > Magic Wand',
  'quick select': 'Tools > Magic Wand',
  'smart object': 'Layer > Convert to Smart Object',
  'remove object': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  'remove person': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  'remove people': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  upscale: 'Image > Image Size',
  'new tab': 'File > New',
  tabs: 'Window > Open Documents',
  'switch tab': 'Window > Open Documents',
  'switch tabs': 'Window > Open Documents',
  'side by side': ['View > Two Up', 'View > Show Before and After'],
  'split view': 'View > Two Up',
  'split screen': 'View > Two Up',
  '2 up': 'View > Two Up',
  'two up': 'View > Two Up',
  'single view': 'View > Two Up',
  'compare documents': 'View > Two Up',
  'compare photos': 'View > Two Up',
  'reset layout': 'Window > Reset Workspace',
  'reset panels': 'Window > Reset Workspace',
  'default workspace': 'Window > Reset Workspace',
  swatches: 'Window > Go to Color Panel',
  'group layers': ['Layer > Group Selected Layers', 'Layer > Group Layer'],
  'save copy': 'File > Save Project As',
};

/** A `SEARCH_ONLY_PHRASES` target as the index spells it: the menu, then the title in the alias table's spelling. */
export function searchPhraseKey(group: string, title: string): string {
  // Two Up is titled Single while it is on; the words that open it also find the way out.
  return group + ' > ' + commandAliasTitle(title === 'Single' ? 'Two Up' : title);
}

const SEARCH_PHRASE_KEYS = new Map(Object.entries(SEARCH_ONLY_PHRASES).map(([phrase, targets]) => [
  phrase,
  [targets].flat().map((target) => {
    const at = target.indexOf(' > ');
    return searchPhraseKey(target.slice(0, at), target.slice(at + 3));
  }),
]));

/**
 * The commands a whole search names: as typed first, then without the words that only say it is about this photo, unless
 * the shared table already answers the whole phrase ("make it square" is a crop).
 */
function plainWordKeys(phrase: string): readonly string[] {
  const exact = SEARCH_PHRASE_KEYS.get(phrase);
  if (exact || commandPhraseTitles(phrase).length > 0) return exact ?? [];
  const bare = phrase.replace(/^(?:make|turn|get|look) /u, '');
  return [bare, bare.replace(SUBJECT, ''), bare.replace(/^(?:photo|image|picture) /u, '')]
    .map((words) => SEARCH_PHRASE_KEYS.get(words)).find((keys) => keys !== undefined) ?? [];
}

/** A row that turns something on or off is found by either word, whichever its label says now. */
const ON_OFF_LABEL = /^(?:Show|Hide) |^(?:Open|Go to) .+ Panel/u;
/** Hiding a panel is no answer to "show layers panel": Go to Layers Panel, listed beside it, is. */
const HIDE_PANEL_LABEL = /^Hide .+ Panel/u;
function onOffWords(command: PaletteCommand): string {
  if ((command.group !== 'View' && command.group !== 'Window') || !ON_OFF_LABEL.test(command.title)) return '';
  return HIDE_PANEL_LABEL.test(command.title) ? ' toggle close' : ' show hide open toggle';
}

/** "Brightness-Contrast" and "Dodge / Burn" are two names; "Edge-Preserving Smooth" is one. */
const PAIRED_LABEL = /^(\p{L}+)(?:-| \/ )(\p{L}+)$/u;
/** Variations on a command, listed after the command itself. */
const VARIATION_GROUPS = new Set(['Look Presets', 'Layer Effects Presets', 'Type Style Presets', 'Tool Options']);
/** "Copy History Summary" and "Clear History" act on the thing; "history" alone asks for the thing. */
const ACTS_ON_THE_THING = new Set(['copy', 'clear', 'delete', 'reset']);
/** Every tool carries these two keywords; its own other names follow them. */
const TOOL_KEYWORDS = new Set(['tool', 'select']);
/** "crop image" is Crop: the last word only says what the command works on. */
const SUBJECT = / (?:photo|image|picture)$/u;

interface Word { text: string; start: number }

interface IndexedCommand {
  command: PaletteCommand;
  index: number;
  title: string;
  lowerTitle: string;
  titleWords: readonly Word[];
  /** Single-spaced lower-case names that are this command's whole label: the shown one and the registered one. */
  labels: readonly string[];
  labelWords: readonly string[];
  halves: readonly string[];
  /** The registered title, then those of the commands folded into this row, as the phrase table spells them. */
  phraseTitles: readonly string[];
  searchPhraseKeys: readonly string[];
  groupWords: readonly string[];
  keywords: ReadonlySet<string>;
  toolName: string | null;
  keywordText: string;
  chord: string | null;
  variation: boolean;
  /** Unavailable for a reason of its own, not for one the whole list shares. */
  refused: boolean;
  actsOnTheThing: boolean;
  /** One-word labels, then a verb and a connector ("Copy to Clipboard" is plain copying), then the rest. */
  shape: 0 | 1 | 2;
}

interface SearchIndex {
  entries: readonly IndexedCommand[];
  words: ReadonlySet<string>;
  /** Words long enough to correct a slip to, by first letter, label words before keywords. */
  spellings: ReadonlyMap<string, readonly string[]>;
}

type DisplayTitle = (command: PaletteCommand) => string;

function wordsOf(text: string): Word[] {
  return Array.from(text.toLowerCase().matchAll(WORD), (match) => ({ text: match[0], start: match.index }));
}

const wordTexts = (text: string): string[] => wordsOf(text).map((word) => word.text);
const singleSpaced = (text: string): string => text.trim().toLowerCase().replace(/\s+/gu, ' ');

function indexCommand(command: PaletteCommand, index: number, title: string): IndexedCommand {
  const titleWords = wordsOf(title);
  const otherTitles = [command.title, ...(command.aliasTitles ?? [])];
  const keywordWords = wordTexts([command.keywords ?? '', ...otherTitles.filter((other) => other !== title)].join(' ') + onOffWords(command));
  const halves = PAIRED_LABEL.exec(title);
  return {
    command,
    index,
    title,
    lowerTitle: title.toLowerCase(),
    titleWords,
    labels: [...new Set([title, ...otherTitles].map(singleSpaced))],
    labelWords: [...new Set([titleWords.map((word) => word.text).join(' '), ...otherTitles.map((other) => wordTexts(other).join(' '))])].filter(Boolean),
    halves: halves ? [halves[1]!.toLowerCase(), halves[2]!.toLowerCase()] : [],
    phraseTitles: otherTitles.map(commandAliasTitle),
    searchPhraseKeys: otherTitles.map((other) => searchPhraseKey(command.group, other)),
    groupWords: wordTexts(command.group),
    keywords: new Set(keywordWords),
    toolName: command.group === 'Tools' ? keywordWords.find((word) => !TOOL_KEYWORDS.has(word)) ?? null : null,
    keywordText: ' ' + keywordWords.join(' ') + ' ',
    chord: command.shortcut ? shortcutChord(command.shortcut, true) : null,
    variation: VARIATION_GROUPS.has(command.group),
    refused: !command.enabled && commandPaletteSharedNeed(command.disabledReason ?? null) === null,
    actsOnTheThing: ACTS_ON_THE_THING.has(titleWords[0]?.text ?? ''),
    shape: titleWords.length === 1 ? 0 : KEYWORD_CONNECTOR_TOKENS.has(titleWords[1]?.text ?? '') ? 1 : 2,
  };
}

function buildIndex(commands: readonly PaletteCommand[], displayTitle: DisplayTitle): SearchIndex {
  const entries = commands.map((command, index) => indexCommand(command, index, displayTitle(command)));
  const titleWords = entries.flatMap((entry) => entry.titleWords.map((word) => word.text));
  const otherWords = entries.flatMap((entry) => [...entry.groupWords, ...wordTexts(entry.command.title), ...entry.keywords]);
  const words = new Set([...titleWords, ...otherWords]);
  const spellings = new Map<string, string[]>();
  for (const word of words) {
    if (word.length < SHORTEST_CORRECTED_WORD) continue;
    const sameLetter = spellings.get(word[0]!);
    if (sameLetter) sameLetter.push(word);
    else spellings.set(word[0]!, [word]);
  }
  return { entries, words, spellings };
}

/** The palette searches one list on every keystroke, so the words are split once per list. */
const indexes = new WeakMap<readonly PaletteCommand[], { displayTitle: DisplayTitle; index: SearchIndex }>();

function searchIndex(commands: readonly PaletteCommand[], displayTitle: DisplayTitle): SearchIndex {
  const known = indexes.get(commands);
  if (known?.displayTitle === displayTitle) return known.index;
  const index = buildIndex(commands, displayTitle);
  indexes.set(commands, { displayTitle, index });
  return index;
}

interface TypedQuery {
  text: string;
  words: readonly string[];
  joined: string;
  /** The words without a closing "photo", when that leaves any. */
  withoutSubject: string | null;
  /** The words without "tool" and "select", for `toolName`. */
  toolName: string;
  chord: string | null;
  phraseTitles: readonly string[];
  /** By menu name: the titles the words name once that menu's own word is left out ("filter blur" is "blur"). */
  phraseTitlesInMenu: Map<string, readonly string[]>;
  searchPhraseKeys: readonly string[];
}

function typedQuery(query: string): TypedQuery {
  const words = wordTexts(query);
  const joined = words.join(' ');
  const phrase = normalizeCommandPhrase(query);
  return {
    text: singleSpaced(query),
    words,
    joined,
    withoutSubject: SUBJECT.test(joined) ? joined.replace(SUBJECT, '') : null,
    toolName: words.filter((word) => !TOOL_KEYWORDS.has(word)).join(' '),
    chord: shortcutChord(query, true),
    phraseTitles: commandPhraseTitles(query),
    phraseTitlesInMenu: new Map(),
    searchPhraseKeys: plainWordKeys(phrase),
  };
}

interface Found {
  entry: IndexedCommand;
  tier: Tier;
  exactTitle?: true;
  hint?: PaletteCommandMatchHint;
  ranges: readonly MatchRange[];
  /** Order inside the alias and keyword tiers, lower first; 0 elsewhere. A keyword tie falls to menu order. */
  order: number;
}

/** "tool" is the Tools group and "selection" is the Select menu. */
function sharesStem(groupWord: string, word: string): boolean {
  return groupWord.startsWith(word) || (groupWord.length > 3 && word.startsWith(groupWord));
}

function phraseTitlesInMenu(entry: IndexedCommand, query: TypedQuery): readonly string[] {
  const { group } = entry.command;
  const known = query.phraseTitlesInMenu.get(group);
  if (known) return known;
  const rest = query.words.filter((word) => word.length < 3 || !entry.groupWords.some((candidate) => sharesStem(candidate, word)));
  const titles = rest.length > 0 && rest.length < query.words.length ? commandPhraseTitles(rest.join(' ')) : [];
  query.phraseTitlesInMenu.set(group, titles);
  return titles;
}

function mergedRanges(ranges: readonly MatchRange[]): MatchRange[] {
  const merged: Array<[number, number]> = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** The typed words side by side in the label, all complete but perhaps the last; -1 when they are not. */
function runInTitle(titleWords: readonly Word[], words: readonly string[]): number {
  for (let at = 0; at + words.length <= titleWords.length; at += 1) {
    if (words.every((word, offset) => {
      const candidate = titleWords[at + offset]!.text;
      return offset === words.length - 1 ? candidate.startsWith(word) : candidate === word;
    })) return at;
  }
  return -1;
}

/** Every typed word is in the label, the menu name or the keywords; a word in none of them rules the command out. */
function matchWords(entry: IndexedCommand, query: TypedQuery): Found | null {
  const { titleWords, groupWords, keywords } = entry;
  const { words } = query;
  if (words.length === 0) return null;

  const run = runInTitle(titleWords, words);
  if (run >= 0) {
    const last = titleWords[run + words.length - 1]!;
    const lastTyped = words[words.length - 1]!;
    const whole = last.text === lastTyped;
    const tier = run === 0 ? (whole ? TIER.prefix : TIER.prefixPartial) : whole ? TIER.word : TIER.wordPartial;
    return { entry, tier, ranges: [[titleWords[run]!.start, last.start + lastTyped.length]], order: 0 };
  }

  const ranges: MatchRange[] = [];
  const used = new Set<Word>();
  const cited: string[] = [];
  let whole = true;
  let inGroup = false;
  for (const word of words) {
    const exact = titleWords.find((candidate) => candidate.text === word && !used.has(candidate));
    const hit = exact ?? (word.length > 1 ? titleWords.find((candidate) => candidate.text.startsWith(word) && !used.has(candidate)) : undefined);
    if (hit) {
      used.add(hit);
      ranges.push([hit.start, hit.start + word.length]);
      whole &&= exact !== undefined;
    } else if (words.length > 1 && word.length > 2 && groupWords.some((candidate) => sharesStem(candidate, word))) {
      inGroup = true;
    } else if (keywords.has(word)) {
      cited.push(word);
    } else if (KEYWORD_CONNECTOR_TOKENS.has(word)) {
      // "save as" is Save Project As before it is Save Project.
      whole = false;
    } else {
      return null;
    }
  }

  if (cited.length > 0) {
    const phrase = entry.keywordText.includes(' ' + query.joined + ' ');
    // A row that needed a keyword carries no title range: the palette reads a range as "the title was typed" when it seats Ask's row.
    return {
      entry, tier: TIER.keyword, ranges: [], hint: { kind: 'keyword', label: phrase ? query.text : cited.join(' ') },
      order: words.length === 1 ? (entry.keywordText.startsWith(' ' + query.joined + ' ') ? 0 : 1) : (words.length - ranges.length) * 100 + (phrase ? 0 : 50) + (ranges.length > 0 ? titleWords.length : 0),
    };
  }
  if (ranges.length === 0) return null;
  // Each label word typed once and the menu beside it: "invert selection", "open file".
  if (whole && ranges.length === titleWords.length) return { entry, tier: TIER.alias, ranges: mergedRanges(ranges), order: inGroup ? 1 : 0 };
  return { entry, tier: whole ? TIER.word : TIER.wordPartial, ranges: mergedRanges(ranges), order: 0 };
}

/** When the label says every word of a phrase too, light it there instead of citing an alias: "blur" in Gaussian Blur. */
function phraseMatch(entry: IndexedCommand, query: TypedQuery, order: number): Found {
  const spelled = query.words.map((word) => entry.titleWords.find((candidate) => candidate.text === word));
  if (spelled.length > 0 && spelled.every((word) => word !== undefined)) {
    return { entry, tier: TIER.alias, ranges: mergedRanges(spelled.map((word) => [word.start, word.start + word.text.length] as const)), order };
  }
  return { entry, tier: TIER.alias, ranges: [], hint: { kind: 'keyword', label: query.text }, order };
}

/** The command named outright or by its words, best way first; null when only a part of a word could match. */
function matchNamed(entry: IndexedCommand, query: TypedQuery): Found | null {
  if (entry.labels.includes(query.text)) {
    const shown = entry.labels[0] === query.text;
    const words = shown ? entry.titleWords : [];
    const last = words[words.length - 1];
    return {
      entry, tier: TIER.label, exactTitle: true, order: 0,
      ranges: shown ? [[words[0]?.start ?? 0, last ? last.start + last.text.length : entry.title.length]] : [],
      ...(shown ? {} : { hint: { kind: 'keyword' as const, label: query.text } }),
    };
  }
  if (query.chord !== null && entry.chord === query.chord) return { entry, tier: TIER.alias, hint: { kind: 'shortcut' }, ranges: [], order: 0 };
  const searchPhraseRank = query.searchPhraseKeys.findIndex((key) => entry.searchPhraseKeys.includes(key));
  if (searchPhraseRank >= 0) return phraseMatch(entry, query, searchPhraseRank - query.searchPhraseKeys.length);
  const phraseRank = query.phraseTitles.findIndex((title) => entry.phraseTitles.includes(title));
  if (phraseRank >= 0) return phraseMatch(entry, query, phraseRank);
  if (entry.halves.includes(query.joined)) return phraseMatch(entry, query, 0);

  const byWords = matchWords(entry, query);
  if (query.joined.length > 0 && entry.labelWords.includes(query.joined)) return { ...(byWords ?? phraseMatch(entry, query, 0)), tier: TIER.label };
  if (byWords && byWords.tier > TIER.alias && entry.phraseTitles.includes(phraseTitlesInMenu(entry, query)[0] ?? '')) return { ...byWords, tier: TIER.alias, order: 1 };
  if (query.withoutSubject !== null && entry.labelWords.includes(query.withoutSubject)) {
    return byWords && byWords.ranges.length > 0 ? { ...byWords, tier: TIER.alias } : phraseMatch(entry, query, 1);
  }
  if (entry.toolName !== null && entry.toolName === query.toolName && (byWords?.tier ?? TIER.fuzzy) > TIER.toolName) {
    return { entry, tier: TIER.toolName, hint: { kind: 'keyword', label: query.text }, ranges: [], order: 0 };
  }
  return byWords;
}

/** The order the finished word will have, so the last letter of "eyedropper" or "resize" does not move the first row. */
function partialOrder(entry: IndexedCommand, query: TypedQuery): number {
  if (entry.toolName !== null && query.toolName.length > 0 && entry.toolName.startsWith(query.toolName)) return 0;
  return entry.keywordText.startsWith(' ' + query.joined) ? 1 : 2;
}

function matchPartOfWord(entry: IndexedCommand, query: TypedQuery, nothingNamed: boolean): Found | null {
  if (nothingNamed && query.words.length > 0) {
    const starts = query.words.every((word) => [...entry.keywords].some((keyword) => keyword.startsWith(word))
      || entry.titleWords.some((candidate) => candidate.text.startsWith(word))
      || (query.words.length > 1 && KEYWORD_CONNECTOR_TOKENS.has(word)));
    if (starts) return { entry, tier: TIER.keywordPartial, hint: { kind: 'keyword', label: query.text }, ranges: [], order: partialOrder(entry, query) };
  }
  if (query.words.length > 0 && entry.groupWords.some((_, at) => query.words.every((word, offset) => entry.groupWords[at + offset]?.startsWith(word)))) {
    return { entry, tier: TIER.group, ranges: [], order: 0 };
  }
  const at = entry.lowerTitle.indexOf(query.text);
  if (at >= 0) return { entry, tier: TIER.substring, ranges: [[at, at + query.text.length]], order: 0 };
  const scattered = fuzzyMatch(query.text, entry.title);
  if (scattered) return { entry, tier: TIER.fuzzy, ranges: scattered.ranges, order: 0 };
  if (nothingNamed && entry.keywordText.includes(query.text)) {
    return { entry, tier: TIER.fuzzy, hint: { kind: 'keyword', label: query.text }, ranges: [], order: 0 };
  }
  return null;
}

/**
 * A command the words name outright leads even when it cannot run now, so its reason answers the search. Past that a
 * command with its own reason not to run comes after every one without, whichever matched better; loose matches (the
 * menu's name, letters inside a word) stay below both. On the Hub nearly every row waits on the editor, so there the
 * match decides: "export" is Export Image and not the one sample whose keywords say it.
 */
function band(tier: Tier): number {
  if (tier === TIER.label) return 0;
  if (tier === TIER.alias) return 1;
  return tier <= TIER.keywordPartial ? 2 : 3;
}

function compareFound(a: Found, b: Found, recentRank: (found: Found) => number): number {
  return band(a.tier) - band(b.tier)
    || Number(a.entry.refused) - Number(b.entry.refused)
    || a.tier - b.tier
    || Number(b.entry.command.enabled) - Number(a.entry.command.enabled)
    || (a.tier > TIER.alias ? Number(a.entry.variation) - Number(b.entry.variation) : 0)
    || (a.tier >= TIER.word ? Number(a.entry.actsOnTheThing) - Number(b.entry.actsOnTheThing) : 0)
    || recentRank(a) - recentRank(b)
    || a.order - b.order
    || (a.tier === TIER.prefix || a.tier === TIER.prefixPartial ? a.entry.shape - b.entry.shape : 0)
    || (a.tier <= TIER.prefixPartial ? a.entry.titleWords.length - b.entry.titleWords.length : 0)
    || (a.tier === TIER.word || a.tier === TIER.wordPartial ? a.entry.title.length - b.entry.title.length : 0)
    || a.entry.index - b.entry.index;
}

function matchClassOf(tier: Tier): PaletteMatchClass {
  if (tier === TIER.keyword || tier === TIER.toolName) return 1;
  return tier <= TIER.wordPartial ? 0 : 2;
}

function searchWords(index: SearchIndex, query: string, recentCommandIds: readonly string[]): PaletteCommandMatch[] {
  const typed = typedQuery(query);
  const named = index.entries.map((entry) => matchNamed(entry, typed));
  const nothingNamed = !named.some(Boolean);
  const found = index.entries.flatMap((entry, at) => named[at] ?? matchPartOfWord(entry, typed, nothingNamed) ?? []);
  const recents = new Map([...recentCommandIds].reverse().map((id, at) => [id, recentCommandIds.length - 1 - at]));
  const recentRank = (match: Found) => recents.get(match.entry.command.id) ?? recentCommandIds.length;

  return found.sort((a, b) => compareFound(a, b, recentRank)).map(({ entry, tier, exactTitle, hint, ranges }) => ({
    ...(exactTitle ? { exactTitle } : {}),
    command: entry.command,
    recent: recents.has(entry.command.id),
    score: TIER.fuzzy - tier,
    ranges: [...ranges],
    ...(hint ? { matchHint: hint } : {}),
    matchClass: matchClassOf(tier),
  }));
}

/** Edits between two words: a letter added, dropped or changed, or two neighbours swapped. Stops counting past `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, beforeLast[j - 2]! + 1);
      row.push(best);
    }
    if (Math.min(...row) > limit) return limit + 1;
    beforeLast = last;
    last = row;
  }
  return last[b.length]!;
}

/** The query with each unknown word replaced by the nearest title word, else alias word; null when one has none. */
function nearSpelling(index: SearchIndex, query: string): string | null {
  let changed = false;
  const corrected: string[] = [];

  for (const text of wordTexts(query)) {
    if (index.words.has(text) || KEYWORD_CONNECTOR_TOKENS.has(text)) {
      corrected.push(text);
      continue;
    }
    if (text.length < SHORTEST_CORRECTED_WORD) return null;
    let nearest: string | null = null;
    let distance = text.length >= 8 ? 3 : 2;
    for (const candidate of index.spellings.get(text[0]!) ?? []) {
      // Only the last letter changed is another form of the word, not a slip: "darker" is a request, not "darken".
      if (candidate.length === text.length && candidate.slice(0, -1) === text.slice(0, -1)) continue;
      const edits = editDistance(text, candidate, distance - 1);
      if (edits < distance) {
        distance = edits;
        nearest = candidate;
      }
    }
    if (nearest === null) return null;
    corrected.push(nearest);
    changed = true;
  }

  return changed ? corrected.join(' ') : null;
}

export const COMMAND_PALETTE_UNAVAILABLE_SECTION = 'Unavailable';

/** The heading a row sits under when nothing is typed; null for a recent one, which the Recent chips above already name. */
export function commandPaletteHomeSection(match: PaletteCommandMatch): string | null {
  if (!match.command.enabled) return COMMAND_PALETTE_UNAVAILABLE_SECTION;
  return match.recent ? null : match.command.group;
}

/** Commands registered outside their menu (Histogram, in View) join it, so each heading appears once. */
function inSections(matches: readonly PaletteCommandMatch[]): PaletteCommandMatch[] {
  const sections = new Map<string | null, PaletteCommandMatch[]>();
  for (const match of matches) {
    const section = commandPaletteHomeSection(match);
    const rows = sections.get(section);
    if (rows) rows.push(match);
    else sections.set(section, [match]);
  }
  return [...sections.values()].flat();
}

export function searchPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
  recentCommandIds: readonly string[],
  displayTitle: DisplayTitle,
): PaletteSearchResult {
  if (query.trim().length === 0) {
    const listed = rankPaletteCommands(commands, query, commands.length, recentCommandIds, displayTitle);
    return { matches: inSections(listed), correctedQuery: null };
  }
  const index = searchIndex(commands, displayTitle);
  const spelled = query.replace(WORD, (word) => SPELLINGS[word.toLowerCase()] ?? word);
  const matches = searchWords(index, spelled, recentCommandIds);
  const correctedQuery = matches.length === 0 ? nearSpelling(index, spelled) : null;
  if (correctedQuery === null) return { matches, correctedQuery };
  const corrected = searchWords(index, correctedQuery, recentCommandIds);
  return { matches: corrected, correctedQuery: corrected.length > 0 ? correctedQuery : null };
}
