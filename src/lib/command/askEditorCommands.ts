import { isRetouchRemoveRequest, isSpotHealRequest } from './spotHealRequest';
import { commandAliasKeywords, commandPhraseRank, commandWordsWithoutArticles } from './commandAliases';
import { joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';
import { stripConversationalEdgesV1 } from './requestNormalizer';
import { imageEngineFallbackKind } from './imageEngineFallbackKind';

const FILLER = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'my', 'photo', 'image', 'picture', 'please', 'to', 'of', 'for', 'in', 'on', 'me', 'can', 'you', 'i', 'want', 'make', 'do']);
const normalized = (words: string): string => words.trim().toLowerCase().replace(/\s+/g, ' ');

const ASK_OWNED_WHOLE_REQUEST_RE = new RegExp(
  [
    '^(?:warmer|cooler|golden hour|noir|cinematic|vintage|moody|dreamy)$',
    '^(?:enhance|auto enhance|auto|auto fix)$',
    '^(?:enhance|fix|improve) (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot))$',
    '^make (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)) (?:better|look (?:good|better|great|nice|professional))$',
    '^(?:clean (?:(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)) )?up|clean up(?: (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|shot)))?)(?: for .+)?$',
  ].join('|'),
  'u',
);

/**
 * Exact command names ignore articles; other requests retain Search Commands’ specific offers. Conversational edges
 * ("now", "please", "can you"…) come off once, through the shared normaliser, before either reading.
 */
export function askEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const spoken = stripConversationalEdgesV1(words);
  // Mood, auto-correction, and shop-cleanup requests belong to Ask's draft, with or without their articles.
  if (!spoken || ASK_OWNED_WHOLE_REQUEST_RE.test(spoken)) return [];
  // Extending the canvas preserves the photo; a square crop would remove the content the person wants to keep.
  const engineFallback = imageEngineFallbackKind(spoken);
  if (engineFallback === 'extension') return matchAskEditorCommands(commands, 'canvas size');
  if (engineFallback) return [];
  const withoutArticles = commandWordsWithoutArticles(spoken);
  if (commands.some(command => normalized(command.title) === withoutArticles)) return matchAskEditorCommands(commands, withoutArticles);
  const offered = matchAskEditorCommands(commands, spoken);
  if (offered.length > 0) return offered;
  return withoutArticles !== spoken ? matchAskEditorCommands(commands, withoutArticles) : [];
}

function matchAskEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const query = normalized(words);
  if (isSpotHealRequest(words)) return commands.filter(command => command.id === 'tool:heal' || command.id === 'tool.heal').slice(0, 1);
  if (isRetouchRemoveRequest(words)) {
    const heal = commands.find(command => command.id === 'tool:heal' || command.id === 'tool.heal');
    const clone = commands.find(command => command.id === 'tool:clone' || command.id === 'tool.clone');
    return [heal, clone].filter((command): command is PaletteCommand => command !== undefined);
  }
  // Printing has no registered editor command.
  if (!query || ASK_OWNED_WHOLE_REQUEST_RE.test(query)) return [];
  if (query === 'print' && !commands.some(command => normalized(command.title) === query)) return [];
  const matches = rankPaletteCommands(commands.map(command => ({ ...command, keywords: joinCommandKeywords(command.keywords, commandAliasKeywords(command.title)) })), query, commands.length);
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
