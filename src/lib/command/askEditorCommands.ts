import { isCableRemovalRequest } from './cableRemovalRequest';
import { isRetouchRemoveRequest, isSpotHealRequest } from './spotHealRequest';
import { commandAliasKeywords, commandPhraseRank, commandWordsWithoutArticles } from './commandAliases';
import { joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';
import { normalizeEverydayCommandWordsV1, stripConversationalEdgesV1 } from './requestNormalizer';
import { imageEngineFallbackKind } from './imageEngineFallbackKind';
import { recentToolIdForAsk, sureToolIdForAsk } from './recentToolWords';
import { readCommandSentence } from './commandSentence';
import { namedLayerCommands, type LayerPage } from './layerNames';
import { isQuickPhotoEditCommandId } from './quickPhotoEditCatalog';
import { isProjectPageActive } from './projectCommandTwins';
import { isProjectExportWish, resolveProjectExportTwin, switchCommandsToProjectTwins } from './projectExportWish';
import { readTextLayerEdits } from './values/textLayerWishes';
import { useEditorStore } from '@/state/editorStore';

const FILLER = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'my', 'photo', 'image', 'picture', 'please', 'to', 'of', 'for', 'in', 'on', 'me', 'can', 'you', 'i', 'want', 'make', 'do']);
const normalized = (words: string): string => words.trim().toLowerCase().replace(/\s+/g, ' ');

const ASK_OWNED_WHOLE_REQUEST_RE = new RegExp(
  [
    '^(?:warmer|cooler|golden hour|noir|cinematic|vintage|moody|dreamy)$',
    '^(?:enhance|auto enhance|auto|auto fix)$',
    // Names nothing to take away: Ask asks what, or reads the mark. The first tool by that name is for red eyes.
    '^(?:remove|delete)$',
    '^(?:enhance|fix|improve) (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot))$',
    '^make (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)) (?:better|look (?:good|better|great|nice|professional))$',
    '^(?:clean (?:(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)) )?up|clean up(?: (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)))?)(?: for .+)?$',
  ].join('|'),
  'u',
);

/**
 * A new arrow on the photo, wherever it should point. An arrow already there is not one to draw: "the arrow", "make arrow
 * bigger" (a new one takes "make an"), or one that only says where something else goes ("add text above arrow").
 */
const NEW_ARROW_RE = new RegExp(
  '^(?:(?:draw|add|put|place|insert|create)(?: me)?(?: (?:an?|some|one|two|three))?|(?:make|give)(?: (?:me|it|this))? (?:an?|some|one|two|three)|point(?: an?)?)'
  + '(?: (?!(?:the|this|that|these|those|my|an?|and|to|on|at|from|in|of|with|above|below|beside|under|underneath|beneath|near|over|behind|by|next|around|inside|bigger|smaller|darker|brighter)\\b)[\\p{L}-]+){0,3}'
  + ' arrows?\\b(?! (?:bigger|smaller|larger|longer|shorter|thicker|thinner|wider|narrower|bolder|darker|lighter|brighter)\\b)', 'u');
/** A second job in the same words: Draw Arrow alone would leave it undone without a word. */
const SECOND_JOB_RE = /\b(?:and|then|also)\s+(?:then |also )?(?:make|remove|erase|delete|brighten|darken|lighten|blur|sharpen|crop|rotate|straighten|flip|resize|replace|change|add|put|write|export|save)\b/u;

/**
 * Exact command names ignore articles; other requests retain Search Commands’ specific offers. Conversational edges
 * ("now", "please", "can you"…) come off once, through the shared normaliser, before either reading.
 * `wholeSentence` also looks for a command in the middle of a sentence; `askToolsFor` says when that is allowed.
 */
export function askEditorCommands(commands: readonly PaletteCommand[], words: string, wholeSentence = false, page: LayerPage | null = useEditorStore.getState().document): PaletteCommand[] {
  // Quick photo edit commands call Ask's own compiler for Search and automation; Ask drafts those words itself.
  const withoutQuickEdits = commands.filter(command => !isQuickPhotoEditCommandId(command.id));
  const found = withoutOppositeSwitch(matchedCommands(withoutQuickEdits, words, wholeSentence, page), words);
  return switchCommandsToProjectTwins(found, withoutQuickEdits, words);
}

/**
 * "Hide the rulers" with no rulers in view: the row now reads Show Rulers, which would do the opposite. The button then
 * stands gray under the name that was asked for and says why, as it does right after a press. When another command
 * answers too ("show only the history": Focus History Panel beside Hide History Panel), that one is the answer.
 */
export function withoutOppositeSwitch(found: PaletteCommand[], words: string): PaletteCommand[] {
  const wanted = turnsOnOrOff(stripConversationalEdgesV1(words));
  const isOpposite = (command: PaletteCommand) => wanted !== null && (turnsOnOrOff(command.title.toLowerCase()) ?? wanted) !== wanted;
  const fitting = found.filter(command => !isOpposite(command));
  return found[0] && fitting.length === 0 ? [doneAlready(found[0])] : fitting;
}

const OTHER_SWITCH: Readonly<Record<string, string>> = { show: 'Hide', hide: 'Show', unhide: 'Hide', enable: 'Disable', disable: 'Enable', on: 'Off', off: 'On' };
const doneAlready = (command: PaletteCommand): PaletteCommand => {
  const title = command.title.replace(/^(?:(?:turn|switch) )?(show|hide|unhide|enable|disable|on|off)\b/iu, (all, word: string) => all.slice(0, -word.length) + OTHER_SWITCH[word.toLowerCase()]!);
  const state = /^(?:show|hide)\b/iu.exec(title)?.[0].toLowerCase();
  return { ...command, title, enabled: false, alreadySatisfied: true, disabledReason: `It is ${state === 'show' ? 'shown' : state === 'hide' ? 'hidden' : turnsOnOrOff(title.toLowerCase())} already.` };
};

/** What the words do to a thing that is on or off: "hide the rulers", "turn the guides off", "Show Rulers". */
const turnsOnOrOff = (words: string): 'on' | 'off' | null => (/^(?:hide|disable|(?:turn|switch) (?:off\b|.+ off$))/u.test(words) ? 'off'
  : /^(?:show|unhide|enable|(?:turn|switch) (?:on\b|.+ on$))/u.test(words) ? 'on' : null);

const byToolId = (commands: readonly PaletteCommand[], wanted: string | null): PaletteCommand[] => (wanted === null ? []
  : commands.filter(({ id, automation }) => id === wanted || automation?.id === wanted || wanted.startsWith('tool:') && id === `tool.${wanted.slice(5)}`));

/** The command a whole sentence means beyond doubt, or none. */
export function sureCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const said = stripConversationalEdgesV1(words);
  const spoken = normalizeEverydayCommandWordsV1(said);
  if (isProjectPageActive() && !SECOND_JOB_RE.test(spoken) && isProjectExportWish(spoken)) {
    const twin = resolveProjectExportTwin(commands, words, true);
    if (twin.length > 0) return twin;
  }
  const found = byToolId(commands, sureToolIdForAsk(spoken) ?? sureToolIdForAsk(said.toLowerCase()));
  return switchCommandsToProjectTwins(found, commands, words);
}

function matchedCommands(commands: readonly PaletteCommand[], words: string, wholeSentence: boolean, page: LayerPage | null): PaletteCommand[] {
  const spoken = normalizeEverydayCommandWordsV1(stripConversationalEdgesV1(words));
  // Mood, auto-correction, and shop-cleanup requests belong to Ask's draft, with or without their articles.
  if (!spoken || ASK_OWNED_WHOLE_REQUEST_RE.test(spoken)) return [];
  // On a project page, a wish to export or download project photos goes to the project's own export twin with its scope.
  if (isProjectPageActive() && !SECOND_JOB_RE.test(spoken) && isProjectExportWish(spoken)) {
    const twin = resolveProjectExportTwin(commands, words, true);
    if (twin.length > 0) return twin;
  }
  // A layer the person calls by its name comes before a thing in the photo, and before placing another file.
  if (page && (!SECOND_JOB_RE.test(spoken) || readTextLayerEdits(page, words).length > 0)) {
    const named = namedLayerCommands(commands, page, words, sentence => askEditorCommands(commands, sentence, true, null));
    if (named.length > 0) return named;
  }
  // Extending the canvas preserves the photo; a square crop would remove the content the person wants to keep.
  const engineFallback = imageEngineFallbackKind(spoken);
  if (engineFallback === 'extension') return matchAskEditorCommands(commands, 'canvas size');
  // Simple on-device lighting/sky and recent-tool requests route here before engineFallback; compound requests stay with Ask.
  const recentToolId = SECOND_JOB_RE.test(spoken) ? null : recentToolIdForAsk(spoken);
  const recent = byToolId(commands, recentToolId);
  if (recent.length > 0) return recent;
  if (engineFallback) return [];
  // Everyday words for a job one command does, whatever the shop or the corner is called.
  if (/^(?:export|save|download)(?: (?:it|this|(?:the|this|my) (?:photo|image|picture)))? for \p{L}/u.test(spoken)) return commands.filter(command => command.id === 'editor.file.export-as');
  if (/^(?:add|put|place|insert) (?:my |our |the |a )?(?:\p{L}+ )?logo\b/u.test(spoken)) return commands.filter(command => command.id === 'editor.file.place-as-layer');
  // The Line tool with its arrowhead on: what the person drags out is a line layer to edit later, not a picture of an arrow.
  if (NEW_ARROW_RE.test(spoken)) return SECOND_JOB_RE.test(spoken) ? [] : commands.filter(command => command.id === 'tool-options:arrow');
  const withoutArticles = commandWordsWithoutArticles(spoken);
  if (commands.some(command => normalized(command.title) === withoutArticles)) return matchAskEditorCommands(commands, withoutArticles);
  const offered = matchAskEditorCommands(commands, spoken);
  if (offered.length > 0) return offered;
  const named = withoutArticles !== spoken ? matchAskEditorCommands(commands, withoutArticles) : [];
  return named.length > 0 || !wholeSentence || SECOND_JOB_RE.test(spoken) ? named : readCommandSentence(commands, words);
}

/** The menu registers tools as `tool:<name>`; Ask's tool checks also accept `tool.<name>`, so keep both spellings. */
function toolCommand(commands: readonly PaletteCommand[], tool: 'heal' | 'clone'): PaletteCommand | undefined {
  return commands.find(command => command.id === `tool:${tool}` || command.id === `tool.${tool}`);
}

/** Single-letter typo on a word of 5+ letters sharing its opening ("straghten" -> "straighten"). */
function isOneEditTypo(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5 || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let diffs = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] === b[i]) continue;
      if (i + 1 < a.length && a[i] === b[i + 1] && a[i + 1] === b[i]) { i += 1; diffs += 1; continue; }
      diffs += 1;
    }
    return diffs === 1;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) { i += 1; j += 1; } else if (!skipped) { skipped = true; j += 1; } else return false;
  }
  return true;
}

/** The commands with their aliases as search words, joined once per list: Ask reads on every render, and the menu hands out the same list until it changes. */
const aliased = new WeakMap<readonly PaletteCommand[], readonly PaletteCommand[]>();
function withAliases(commands: readonly PaletteCommand[]): readonly PaletteCommand[] {
  let known = aliased.get(commands);
  if (!known) {
    known = commands.map(command => ({ ...command, keywords: joinCommandKeywords(command.keywords, commandAliasKeywords(command.title)) }));
    aliased.set(commands, known);
  }
  return known;
}

function matchAskEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const query = normalized(words);
  if (isSpotHealRequest(words)) {
    const heal = toolCommand(commands, 'heal');
    return heal ? [heal] : [];
  }
  if (isCableRemovalRequest(words)) {
    const findCables = commands.find(command => command.id === 'editor.filter.find-cables-and-wires');
    if (findCables) return [findCables];
  }
  if (isRetouchRemoveRequest(words)) {
    return [toolCommand(commands, 'heal'), toolCommand(commands, 'clone')].filter((command): command is PaletteCommand => command !== undefined);
  }
  // Printing has no registered editor command.
  if (!query || ASK_OWNED_WHOLE_REQUEST_RE.test(query)) return [];
  if (query === 'print' && !commands.some(command => normalized(command.title) === query)) return [];
  const matches = rankPaletteCommands(withAliases(commands), query, commands.length);
  if (matches.length === 0) {
    const named = query.split(/[^a-z0-9°:]+/).filter(word => word && !FILLER.has(word));
    if (named.length === 1) {
      const typoMatch = commands.find(command => isOneEditTypo(named[0]!, normalized(command.title)));
      if (typoMatch) return matchAskEditorCommands(commands, typoMatch.title);
    }
    return [];
  }
  const alias = matches[0]?.matchHint;
  const exactAlias = alias?.kind === 'keyword' && normalized(alias.label) === query;
  const explicitPhrase = matches[0] && commandPhraseRank(matches[0].command.title, query) !== null;
  // The palette's first result is only a guess when a word of the request names nothing about the command:
  // "remove the car" must not offer Delete Layer because both say "remove".
  const first = matches[0];
  if (first && normalized(first.command.title) !== query && !exactAlias && !explicitPhrase) {
    const known = normalized(`${first.command.title} ${first.command.keywords ?? ''}`).split(/[^a-z0-9°:]+/);
    const named = query.split(/[^a-z0-9°:]+/).filter(word => word && !FILLER.has(word));
    if (named.length === 0 || !named.every(word => known.some(term => term === word || term.length > 3 && word.length > 3 && (term.startsWith(word) || word.startsWith(term))))) return [];
  }
  return matches.filter((match, index) => index === 0
    || normalized(match.command.title) === query
    || exactAlias && (!explicitPhrase || commandPhraseRank(match.command.title, query) !== null) && match.matchHint?.kind === 'keyword' && normalized(match.matchHint.label) === query)
    .slice(0, 3).map(match => commands.find(command => command.id === match.command.id)!);
}
