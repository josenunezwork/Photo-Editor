/** Lettering that is to say something else: “Change 925 Sterling Silver to 14K Gold Plated”. The colors named in it are words on a card, and no thing gets another color. */
const COLORS = /^(?:black|white|gr[ae]y|silver|gold(?:en)?|red|orange|coral|yellow|green|olive|mint|teal|turquoise|blue|navy|purple|violet|pink|rose|brown|tan|beige|cream|ivory|and|&)$/iu;
const CHANGE = /\b(?:change|replace|correct|swap|reword)\s+(?!(?:the|this|that|these|those|my|its|all|both|every|each|an?)\s)(.{2,80}?)\s+(?:to|into|with|by)\s+(.{2,80}?)(?=[.;!?](?:\s|$)|,\s|\s+(?:and|but|then)\s|$)/giu;

const quotedWhole = /^["“”'‘’«»„].+["“”'‘’«»„]$/u;
/** In quotes, or every word as it stands in a title or a number, and more than the name of a color. */
const isLettering = (words: string): boolean => {
  if (quotedWhole.test(words)) return true;
  const all = words.split(/\s+/u);
  return all.every((word) => /^[\p{Lu}\p{N}$€£&%]/u.test(word)) && all.some((word) => !COLORS.test(word));
};

/** The wish with such lettering left out, for whoever asks what kind of work it is. */
export const withoutLettering = (wish: string): string => wish.replace(CHANGE, (all: string, from: string, to: string) => (isLettering(from) && isLettering(to) ? 'change the lettering' : all));
