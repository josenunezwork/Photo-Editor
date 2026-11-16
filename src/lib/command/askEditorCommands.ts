import { isSpotHealRequest } from '@/lib/automation/agent/creativePartner/spotHealRequest';
import { commandAliasKeywords, commandPhraseRank, commandWordsWithoutArticles } from './commandAliases';
import { joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';

const FILLER = new Set(['the', 'a', 'an', 'it', 'this', 'that', 'my', 'photo', 'image', 'picture', 'please', 'to', 'of', 'for', 'in', 'on', 'me', 'can', 'you', 'i', 'want', 'make', 'do']);
const normalized = (words: string): string => words.trim().toLowerCase().replace(/\s+/g, ' ');

/** Exact command names ignore articles; other requests retain Search Commands’ specific offers. */
export function askEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const withoutArticles = commandWordsWithoutArticles(words);
  if (commands.some(command => normalized(command.title) === withoutArticles)) return matchAskEditorCommands(commands, withoutArticles);
  const offered = matchAskEditorCommands(commands, words);
  if (offered.length > 0) return offered;
  return withoutArticles !== normalized(words) ? matchAskEditorCommands(commands, withoutArticles) : [];
}

function matchAskEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const query = normalized(words);
  if (isSpotHealRequest(words)) return commands.filter(command => command.id === 'tool:heal' || command.id === 'tool.heal').slice(0, 1);
  // Mood requests belong to the draft, and printing has no registered editor command.
  if (!query || /^(?:warmer|cooler|golden hour|noir|cinematic|vintage|moody|dreamy)$/.test(query)) return [];
  if (query === 'print' && !commands.some(command => normalized(command.title) === query)) return [];
  const matches = rankPaletteCommands(commands.map(command => ({ ...command, keywords: joinCommandKeywords(command.keywords, commandAliasKeywords(command.title)) })), words, commands.length);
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
