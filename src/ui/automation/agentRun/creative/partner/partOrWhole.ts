import type { Selection } from '@/model/Selection';

/** Things that sit on another thing: a click on one may find the whole thing it sits on. */
const SITS_ON = /\b(?:stickers?|labels?|tags?|price ?tags?|logos?|marks?|badges?|stamps?|seals?|barcodes?|texts?|writing|letters?|words?|numbers?|prices?|prints?|patterns?|stains?|spots?|specks?|scratch(?:es)?|dents?|chips?|cracks?|scuffs?|smudges?|fingerprints?|dust|dirt|lint|hairs?|threads?|crumbs?|drips?|drops?|glare|reflections?|buttons?|zips?|zippers?|screws?|handles?|lids?|caps?|corks?|straws?|bows?|ribbons?)$/iu;
/** A thing that sits on another is seldom larger than this share of the photo. */
const PART_OF_PHOTO = 0.05;

/** Whether what a click found is too large to be the thing that was named: "the sticker" and the whole mug. */
export function isLargerThanNamed(thing: string | undefined, share: number): boolean {
  return thing !== undefined && share > PART_OF_PHOTO && SITS_ON.test(thing.trim().split(/ (?:on|in|at|of|by|from|with|under|over)\b/iu, 1)[0]!);
}

export type PartOrWhole = 'part' | 'whole';
/** Asks the person which is meant, with what the click found shown on the photo; null where the question went away. */
export type AskPartOrWhole = (whole: Selection, signal: AbortSignal) => Promise<PartOrWhole | null>;
