import { commandAliasKeywords, commandPhraseRank } from './commandAliases';
import { joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';
import { stripConversationalEdgesV1 } from './requestNormalizer';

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

/** Reuse Search Commands' first result; additional choices must name the exact same alias. */
export function askEditorCommands(commands: readonly PaletteCommand[], words: string): PaletteCommand[] {
  const query = stripConversationalEdgesV1(words);
  // Mood, auto-correction, and shop-cleanup requests belong to Ask's draft, and printing has no registered editor command.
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
