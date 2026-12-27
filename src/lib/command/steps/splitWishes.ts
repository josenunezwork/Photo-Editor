import { stripConversationalEdgesV1 } from '../requestNormalizer';

/** One wish, whatever joins its words. */
const ONE_WISH = /\b(?:black (?:and|&|n) white|salt (?:and|&) pepper|teal (?:and|&) orange|orange (?:and|&) teal|cut (?:and|&) paste|copy (?:and|&) paste|before (?:and|&) after|shadows (?:and|&) highlights|highlights (?:and|&) shadows|(?:(?:red|green|blue),? )+(?:and|&) (?:red|green|blue)(?: channels?)?)\b/giu;
const FILLER = /^(?:a|an|the|some|it|this|that|too|also|please|make it|add|give it|thanks?|thank you)$/u;
/** How a wish begins: a verb of the editor, or a word that says how the photo should be. */
const BEGINS = '(?:make|crop|cut|turn|rotate|flip|mirror|save|export|download|print|add|put|place|write|remove|delete|erase|hide|show|blur|sharpen|brighten|darken|lighten|resize|scale|straighten|select|invert|fill|center|move|duplicate|copy|undo|convert|change|set|give|take|get|reduce|increase|lift|boost|smooth|soften|share|zoom|bring|more|less|warmer|cooler|brighter|darker|sharper|smaller|bigger|lighter|square|black|sepia|vintage)';
/** "Flip it an save", "crop n rotate", "flip + sepia". */
const TYPED_AND = new RegExp(`\\s+(?:an|n|nd|adn|und|&|\\+)\\s+(?=(?:it |then )?${BEGINS}\\b)`, 'giu');
const JOINERS = /\s*(?:[,;]\s*(?!\d)|[.!?]\s+|\n+|\s(?:and then|and|then|plus|also|after that|afterwards|as well as|followed by|when (?:that|this|it)(?:'s| is) done|once (?:that|this|it)(?:'s| is) done)(?=[\s,]))[\s,]*(?:(?:and|then|also|plus|after that|afterwards|finally|lastly|at the end|when (?:that|this|it)(?:'s| is) done|once (?:that|this|it)(?:'s| is) done)[\s,]+)*/iu;
const LEAD = /^(?:first(?: of all)?|firstly|second(?:ly)?|third(?:ly)?|next|finally|lastly|at the end|in the end|afterwards|if possible|with)[\s,]+(?=\S)/iu;

const ING: Readonly<Record<string, string>> = { cropping: 'crop', cutting: 'cut', flipping: 'flip', saving: 'save', making: 'make', resizing: 'resize', rotating: 'rotate', removing: 'remove', erasing: 'erase', duplicating: 'duplicate', scaling: 'scale', putting: 'put', hiding: 'hide', reducing: 'reduce', increasing: 'increase', smoothing: 'smooth', setting: 'set', taking: 'take', giving: 'give' };
const plainVerb = (words: string): string => words.replace(/^(\p{L}+)ing\b/iu, (all, stem: string) => ING[all.toLowerCase()] ?? stem);

/** "Save it after cropping it" and "before you save it, crop it": said in the other order than done. */
function inTheOrderDone(words: string): string {
  const after = /^(.+?),? after (?:you(?:'ve| have)? |having )?((?:\p{L}+ing|cropped|resized|rotated|flipped|sharpened)\b.+)$/iu.exec(words);
  if (after) return `${plainVerb(after[2]!).replace(/^(crop|flip)ped\b|^(resize|rotate)d\b|^(sharpen)ed\b/iu, '$1$2$3')}, ${after[1]!}`;
  const before = /^before (?:you |i |we )?(.+?), (.+)$/iu.exec(words) ?? /^(.+?),? before (?:you |i |we )?((?:\p{L}+ing|save|export|print|share)\b.+)$/iu.exec(words);
  if (!before) return words;
  return /^before /iu.test(words) ? `${before[2]!}, ${plainVerb(before[1]!)}` : `${before[1]!}, ${plainVerb(before[2]!)}`;
}

/** "Make the sky and the sea bluer": what the last one says is meant for each. */
const NAMES_A_THING = /^(make|turn|set|get) ((?:the|my|our|his|her|their) [\p{L}-]+)$/iu;
const THING_AND_HOW = /^(?:the|my|our|his|her|their) [\p{L}-]+ (.+)$/iu;
function shareWhatIsSaidOnce(pieces: readonly string[]): string[] {
  const shared = [...pieces];
  for (let at = shared.length - 2; at >= 0; at -= 1) {
    const thing = NAMES_A_THING.exec(shared[at]!);
    const how = THING_AND_HOW.exec(shared[at + 1]!)?.[1] ?? (thing && new RegExp(`^${thing[1]!} (?:the|my|our|his|her|their) [\\p{L}-]+ (.+)$`, 'iu').exec(shared[at + 1]!)?.[1]);
    if (!thing || !how) continue;
    shared[at] = `${shared[at]!} ${how}`;
    if (!shared[at + 1]!.toLowerCase().startsWith(`${thing[1]!.toLowerCase()} `)) shared[at + 1] = `${thing[1]!} ${shared[at + 1]!}`;
  }
  return shared;
}

/** The wishes of a message, each in its own words and in the order in which they are to be done. One wish comes back as one. */
export function splitWishes(message: string): string[] {
  const spoken = inTheOrderDone(stripConversationalEdgesV1(message).replace(TYPED_AND, ' and '));
  const pieces = spoken.replace(ONE_WISH, wish => wish.replaceAll(' ', '\u0001')).split(JOINERS)
    .map(piece => stripConversationalEdgesV1(piece.replaceAll('\u0001', ' ').replace(LEAD, '')))
    .filter(piece => piece.length > 0 && !FILLER.test(piece));
  return shareWhatIsSaidOnce(pieces);
}
