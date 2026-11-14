import { commandAliasKeywords, commandPhraseRank } from './commandAliases';
import { joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';

const normalized = (words: string): string => words.trim().toLowerCase().replace(/\s+/g, ' ');

/** Reuse Search Commands' first result; additional choices must name the exact same alias. */
export function askEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const query = normalized(words);
  // Mood requests belong to the draft, and printing has no registered editor command.
  if (!query || /^(?:warmer|cooler|golden hour|noir|cinematic|vintage|moody|dreamy)$/.test(query)) return [];
  if (query === 'print' && !commands.some(command => normalized(command.title) === query)) return [];
  const matches = rankPaletteCommands(commands.map(command => ({ ...command, keywords: joinCommandKeywords(command.keywords, commandAliasKeywords(command.title)) })), words, commands.length);
  const alias = matches[0]?.matchHint;
  const exactAlias = alias?.kind === 'keyword' && normalized(alias.label) === query;
  const explicitPhrase = matches[0] && commandPhraseRank(matches[0].command.title, query) !== null;
  return matches.filter((match, index) => index === 0
    || normalized(match.command.title) === query
    || exactAlias && (!explicitPhrase || commandPhraseRank(match.command.title, query) !== null) && match.matchHint?.kind === 'keyword' && normalized(match.matchHint.label) === query)
    .slice(0, 3).map(match => commands.find(command => command.id === match.command.id)!);
}
