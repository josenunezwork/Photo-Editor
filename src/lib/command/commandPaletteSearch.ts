import { COMMAND_PHRASES, commandAliasTitle, commandPhraseTitles, normalizeCommandPhrase } from './commandAliases';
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
import {
  ANY_MENU, CLOSEST, SUBJECT, begunPhraseKeys, phraseNote, openingPhraseKeys, plainWordKeys, readWish, searchPhraseKey, translateSpanishQuery, wishContent, type LabelKey,
} from './searchWishes';
import { SEARCH_ONLY_PHRASES } from './searchWords';

/**
 * What a person typing in Search Commands gets. Ask ranks its editor tools with `rankPaletteCommands`, so a change
 * there changes which tool Ask offers for a sentence; the order of this list is decided here.
 */
export interface PaletteSearchResult {
  matches: PaletteCommandMatch[];
  /** The words searched instead, when the typed ones found nothing and a near spelling did. */
  correctedQuery: string | null;
  /** Said above the rows when they are not what the words ask: nothing here does that, it takes two steps, or these are only near. */
  note: string | null;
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

/** At or below this only letters inside a word matched, which a near spelling or a read wish beats. */
const LOOSE_SCORE = TIER.fuzzy - TIER.group;

const WORD = /[\p{L}\p{N}°:]+/gu;
const SPELLINGS: Readonly<Record<string, string>> = { centre: 'center', grey: 'gray', greys: 'grays', bg: 'background' };
const americanSpelling = (word: string): string => SPELLINGS[word] ?? word.replace(/^colour/u, 'color');
/** Shorter words have too many neighbours one letter away ("move", "more") to guess at. */
const SHORTEST_CORRECTED_WORD = 4;
/** English inflectional last letters: "darker" vs "darken" is a request, not a slip; "zoon" vs "zoom" is a slip. */
const INFLECT_END = /[rndsye]$/u;
/** Simple English plural stem used only when the plural word itself does not match a command. */
function singularOf(word: string): string | null {
  if (word.length < 4 || !word.endsWith('s') || word.endsWith('ss')) return null;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(?:ch|sh|x|z)es$/u.test(word)) return word.slice(0, -2);
  return word.slice(0, -1);
}
const DIMENSION_TOKEN = /^\d+(?:px|%|dpi|cm|mm|in)?$/u;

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
/** "Copy History Summary", "Clear History" and "Hide History Panel" act on the thing; "history" alone asks for the thing. */
const ACTS_ON_THE_THING = new Set(['copy', 'clear', 'delete', 'reset']);
/** Every tool carries these two keywords; its own other names follow them. */
const TOOL_KEYWORDS = new Set(['tool', 'select']);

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
  registeredWords: ReadonlySet<string>;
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
    registeredWords: new Set(otherTitles.flatMap(wordTexts)),
    keywords: new Set(keywordWords),
    toolName: command.group === 'Tools' ? keywordWords.find((word) => !TOOL_KEYWORDS.has(word)) ?? null : null,
    keywordText: ' ' + keywordWords.join(' ') + ' ',
    chord: command.shortcut ? shortcutChord(command.shortcut, true) : null,
    variation: VARIATION_GROUPS.has(command.group),
    refused: !command.enabled && commandPaletteSharedNeed(command.disabledReason ?? null) === null,
    actsOnTheThing: ACTS_ON_THE_THING.has(titleWords[0]?.text ?? '') || HIDE_PANEL_LABEL.test(command.title),
    shape: titleWords.length === 1 ? 0 : KEYWORD_CONNECTOR_TOKENS.has(titleWords[1]?.text ?? '') ? 1 : 2,
  };
}

function buildIndex(commands: readonly PaletteCommand[], displayTitle: DisplayTitle): SearchIndex {
  const entries = commands.map((command, index) => indexCommand(command, index, displayTitle(command)));
  const titleWords = entries.flatMap((entry) => entry.titleWords.map((word) => word.text));
  const otherWords = entries.flatMap((entry) => [...entry.groupWords, ...wordTexts(entry.command.title), ...entry.keywords]);
  const words = new Set([...titleWords, ...otherWords, ...phraseWords()]);
  const spellings = new Map<string, string[]>();
  for (const word of words) {
    if (word.length < SHORTEST_CORRECTED_WORD) continue;
    const sameLetter = spellings.get(word[0]!);
    if (sameLetter) sameLetter.push(word);
    else spellings.set(word[0]!, [word]);
  }
  return { entries, words, spellings };
}

let knownPhraseWords: ReadonlySet<string> | null = null;
/** Every word of the phrase tables: such a word is no slip ("bluer"), and a slip may be mended to it ("wrinkels"). */
function phraseWords(): ReadonlySet<string> {
  knownPhraseWords ??= new Set([...Object.keys(SEARCH_ONLY_PHRASES), ...Object.values(COMMAND_PHRASES).flat()].flatMap(wordTexts));
  return knownPhraseWords;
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
  let registeredHit = false;
  let skippedConnectors = 0;
  for (const word of words) {
    const singular = singularOf(word);
    const exact = titleWords.find((candidate) => candidate.text === word && !used.has(candidate))
      ?? (singular !== null ? titleWords.find((candidate) => candidate.text === singular && !used.has(candidate)) : undefined);
    const hit = exact ?? (word.length > 1 ? titleWords.find((candidate) => candidate.text.startsWith(word) && !used.has(candidate)) : undefined);
    if (hit) {
      used.add(hit);
      ranges.push([hit.start, hit.start + Math.min(word.length, hit.text.length)]);
      whole &&= exact !== undefined && exact.text === word;
    } else if (words.length > 1 && word.length > 2 && groupWords.some((candidate) => sharesStem(candidate, word))) {
      inGroup = true;
    } else if (keywords.has(word) || (singular !== null && keywords.has(singular))) {
      cited.push(word);
      registeredHit ||= entry.registeredWords.has(word) || (singular !== null && entry.registeredWords.has(singular));
    } else if (KEYWORD_CONNECTOR_TOKENS.has(word)) {
      // "save as" is Save Project As before it is Save Project.
      whole = false;
      skippedConnectors += 1;
    } else {
      return null;
    }
  }

  if (cited.length > 0) {
    const phrase = entry.keywordText.includes(' ' + query.joined + ' ');
    // A row that needed a keyword carries no title range: the palette reads a range as "the title was typed" when it seats Ask's row.
    return {
      entry, tier: TIER.keyword, ranges: [], hint: { kind: 'keyword', label: phrase ? query.text : cited.join(' ') },
      order: words.length === 1
        ? (registeredHit ? -1 : entry.keywordText.startsWith(' ' + query.joined + ' ') ? 0 : 1)
        : (words.length - ranges.length) * 100 + (phrase ? 0 : 50) + (registeredHit ? -25 : 0) + (ranges.length > 0 ? titleWords.length : 0),
    };
  }
  if (ranges.length === 0) return null;
  // Each label word typed once and the menu beside it: "invert selection", "open file".
  if (whole && ranges.length === titleWords.length) return { entry, tier: TIER.alias, ranges: mergedRanges(ranges), order: inGroup ? 1 : 0 };
  return { entry, tier: whole ? TIER.word : TIER.wordPartial, ranges: mergedRanges(ranges), order: skippedConnectors };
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
  const searchPhraseRank = query.searchPhraseKeys.findIndex((key) => entry.searchPhraseKeys.includes(key));
  // A curated list may lead with something else than the command of that very name: "border" is the canvas before the selection's.
  if (searchPhraseRank < 0 && query.searchPhraseKeys.length > 0 && entry.refused && entry.labels.includes(query.text)) return phraseMatch(entry, query, 0);
  if (searchPhraseRank < 0 && entry.labels.includes(query.text)) {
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
  if (query.words.length > 1 && query.words.every((word) => entry.titleWords.some((candidate) => candidate.text.startsWith(word)))) return 0;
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

/** How many commands a wish lists: it names the nearest, not everything near. */
const MOST_WISHED = 6;

function wishedCommands(index: SearchIndex, keys: readonly string[], recentCommandIds: readonly string[]): PaletteCommandMatch[] {
  const names = (entry: IndexedCommand, key: string) => (key.startsWith(ANY_MENU)
    ? entry.phraseTitles.includes(key.slice(ANY_MENU.length)) : entry.searchPhraseKeys.includes(key));
  const entries = [...new Set(keys.flatMap((key) => index.entries.filter((entry) => names(entry, key))))];
  return entries.sort((a, b) => Number(a.refused) - Number(b.refused)).slice(0, MOST_WISHED).map(({ command }) => ({
    command, recent: recentCommandIds.includes(command.id), score: 0, ranges: [], matchClass: 2 as const,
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

/** Two letters traded places with others between them: "rezise". */
function isSwap(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const at = [...a].flatMap((letter, index) => (letter === b[index] ? [] : [index]));
  return at.length === 2 && a[at[0]!] === b[at[1]!] && a[at[1]!] === b[at[0]!];
}

/** "Sharpening" and "bluring" ask for Sharpen and Blur. */
function verbOf(index: SearchIndex, word: string): string | null {
  const stem = /^(.{3,})ing$/u.exec(word)?.[1];
  return stem === undefined ? null : [stem, stem + 'e', stem.replace(/(.)\1$/u, '$1')].find((known) => index.words.has(known)) ?? null;
}

/** Same letters scrambled after the same opening letter: "burl" -> "blur". */
function isAnagram(a: string, b: string): boolean {
  return a.length === b.length && a.length >= 4 && [...a].sort().join('') === [...b].sort().join('');
}

/** Every letter of `short` appears in `long` at least as many times: a dropped-letter slip ("rezie" -> "resize"). */
function lettersContained(short: string, long: string): boolean {
  const counts = new Map<string, number>();
  for (const ch of long) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  for (const ch of short) {
    const left = counts.get(ch) ?? 0;
    if (left === 0) return false;
    counts.set(ch, left - 1);
  }
  return true;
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
    const verb = verbOf(index, text);
    if (verb !== null) {
      corrected.push(verb);
      changed = true;
      continue;
    }
    const candidates = index.spellings.get(text[0]!) ?? [];
    let nearest: string | null = null;
    let distance = text.length >= 8 ? 3 : 2;
    for (const candidate of candidates) {
      // Only the last letter changed between two English inflections is another form, not a slip: "darker" vs "darken".
      if (candidate.length === text.length && candidate.slice(0, -1) === text.slice(0, -1) && INFLECT_END.test(text) && INFLECT_END.test(candidate)) continue;
      const edits = isSwap(text, candidate) || isAnagram(text, candidate) ? 1 : editDistance(text, candidate, distance - 1);
      if (edits < distance) {
        distance = edits;
        nearest = candidate;
      }
    }
    // Second pass for two-letter drops in medium words ("rezie" -> "resize", "vinete" -> "vignette") and phonetic drops in long words ("briteness" -> "brightness").
    if (nearest === null && text.length >= 5) {
      for (const candidate of candidates) {
        if (candidate.length < 6 || candidate[candidate.length - 1] !== text[text.length - 1]) continue;
        if (text.length >= 9 && candidate.startsWith(text.slice(0, 3)) && candidate.endsWith(text.slice(-3)) && editDistance(text, candidate, 3) <= 3) {
          nearest = candidate;
          break;
        }
        if (candidate.startsWith(text.slice(0, 2)) && lettersContained(text, candidate) && editDistance(text, candidate, 2) <= 2) {
          nearest = candidate;
          break;
        }
      }
    }
    if (nearest === null) return null;
    corrected.push(nearest);
    changed = true;
  }

  return changed ? corrected.join(' ') : null;
}

export const COMMAND_PALETTE_UNAVAILABLE_SECTION = 'Unavailable';

export const COMMAND_PALETTE_RECENT_SECTION = 'Recent';
/** Enough to find what was just used; the rest stay in their menus below. */
const RECENT_ROWS = 5;

/** The heading a row sits under when nothing is typed. */
export function commandPaletteHomeSection(match: PaletteCommandMatch): string {
  if (!match.command.enabled) return COMMAND_PALETTE_UNAVAILABLE_SECTION;
  return match.recent ? COMMAND_PALETTE_RECENT_SECTION : match.command.group;
}

/** Commands registered outside their menu (Histogram, in View) join it, so each heading appears once. */
function inSections(matches: readonly PaletteCommandMatch[]): PaletteCommandMatch[] {
  const sections = new Map<string, PaletteCommandMatch[]>();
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
    const listed = rankPaletteCommands(commands, query, commands.length, recentCommandIds.slice(0, RECENT_ROWS), displayTitle);
    return { matches: inSections(listed), correctedQuery: null, note: null };
  }
  const index = searchIndex(commands, displayTitle);
  const translated = translateSpanishQuery(query, index.words);
  const normalizedInput = (translated ?? query)
    .replace(/\bb\/w\b/giu, 'black and white')
    .replace(/\bblack n white\b/giu, 'black and white');
  const spelled = normalizedInput.replace(WORD, (word) => americanSpelling(word.toLowerCase()));
  const matches = searchWords(index, spelled, recentCommandIds);
  const phrase = normalizeCommandPhrase(spelled);
  const note = phraseNote(phrase);
  const long = phrase.split(' ').length > 2;
  const best = matches[0]?.score ?? -1;
  const ledBy = (keys: readonly string[]): PaletteSearchResult | null => {
    const led = wishedCommands(index, keys, recentCommandIds);
    const listed = new Set(led.map((match) => match.command.id));
    return led.length > 0 ? { matches: [...led, ...matches.filter((match) => !listed.has(match.command.id))], correctedQuery: null, note } : null;
  };
  if (best > TIER.fuzzy - TIER.keyword) return { matches, correctedQuery: null, note };
  if (best === TIER.fuzzy - TIER.keyword) return (long ? ledBy(openingPhraseKeys(phrase)) : null) ?? { matches, correctedQuery: null, note };
  const begun = ledBy(begunPhraseKeys(phrase));
  if (begun) return begun;
  // Words that only begin some keywords of one command name it when there are one or two; of a sentence they say little.
  if (!long && best > LOOSE_SCORE) return { matches, correctedQuery: null, note };

  const labelKey: LabelKey = (label) => index.entries.find((entry) => !entry.variation && entry.labels.includes(label))?.searchPhraseKeys[0] ?? null;
  const wished = (words: string): PaletteSearchResult | null => {
    const wish = readWish(words, labelKey);
    const found = wish ? wishedCommands(index, wish.keys, recentCommandIds) : [];
    return wish && found.length > 0 ? { matches: found, correctedQuery: null, note: wish.note } : null;
  };
  const correctedQuery = nearSpelling(index, spelled);
  const mended = (): PaletteSearchResult | null => {
    if (correctedQuery === null) return null;
    const corrected = searchWords(index, correctedQuery, recentCommandIds).filter((match) => match.score > LOOSE_SCORE);
    return corrected.length > 0 ? { matches: corrected, correctedQuery, note: phraseNote(normalizeCommandPhrase(correctedQuery)) } : null;
  };
  /** The naming words together, without bare numbers ("resize to 1080"), then the last one ("lower the saturation"). */
  const nearest = (): PaletteSearchResult | null => {
    const content = wishContent(phrase);
    if (content.length === 0 || content.length === phrase.split(' ').length && content.length === 1) return null;
    const withoutNumbers = content.filter((word) => !DIMENSION_TOKEN.test(word)).join(' ');
    for (const words of new Set([content.join(' '), ...(withoutNumbers ? [withoutNumbers] : []), content[content.length - 1]!, content[0]!])) {
      const found = searchWords(index, words, recentCommandIds).filter((match) => match.score >= TIER.fuzzy - TIER.keyword).slice(0, MOST_WISHED);
      if (found.length > 0) return { matches: found.map(({ command, recent }) => ({ command, recent, score: 0, ranges: [], matchClass: 2 })), correctedQuery: null, note: CLOSEST };
    }
    return null;
  };
  // One or two words that find nothing are likelier a slip; a sentence is likelier a wish with a word nobody listed.
  return (long ? wished(phrase) ?? mended() : mended() ?? wished(phrase))
    ?? (correctedQuery !== null && matches.length === 0 ? wished(normalizeCommandPhrase(correctedQuery)) : null)
    ?? nearest()
    ?? { matches, correctedQuery: null, note: null };
}
