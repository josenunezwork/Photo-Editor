const PHOTO_SIZE = /\b(?:wide|high|tall|the size)$|^(?:\d+(?:\.\d+)? ?(?::|by|x|×) ?\d+(?:\.\d+)?|square)$/u;
const HAS_A_SIZE = /\b(?:crop|cut|square|size|resize|scale|wide|high|tall|width|height|canvas|borders?|frame|margins?|padding|space|room|save|export|download|guide|rectangle|transform)\b/iu;
/** "1200 wide", "4 by 5" and "half the size" are a wish of their own after a blur, and a new value after a crop or a size. */
export const saysSizeOfPhoto = (said: string, before: string): boolean => PHOTO_SIZE.test(said) && !HAS_A_SIZE.test(before);

const shapeOf = (said: string): number | null => {
  const pair = /(\d+(?:\.\d+)?) ?(?::|by|x|×) ?(\d+(?:\.\d+)?)/u.exec(said);
  return pair ? Number(pair[1]) / Number(pair[2]) : /\bsquare\b/u.test(said) ? 1 : null;
};
/** "2000 x 2000" after "crop it square" cuts nothing more: it is a size. After "crop it to 16:9" it is another shape. */
export function isSizeOfSameShape(value: string, crop: string): boolean {
  const shape = shapeOf(value), before = shapeOf(crop);
  return shape !== null && (value.match(/\d+(?:\.\d+)?/gu) ?? []).every(figure => Number(figure) > 50) && value !== 'square' && (before === null || Math.abs(shape / before - 1) < 0.01);
}

/**
 * "Feather it" after "select the sky", "hide it" after "add some text": the sentence with the thing said out. Null when
 * the words are about the whole photo, or about what was cut out ("put it on white") and not about the selection.
 */
export function aboutTheThing(said: string, thing: string): string | null {
  const it = /\b(?:it|them|that|this|the copy)\b/u;
  if (!it.test(said) || /^(?:save|export|download|print|share|resize|crop|undo)\b/u.test(said)) return null;
  if (thing !== 'selection') return said.replace(it, `the ${thing}`);
  // Only the pixels inside go; "delete the selection" is heard as taking the marking itself away.
  if (/^(?:delete|erase|remove|cut) \S+(?: out| away)?$/u.test(said)) return 'cut pixels';
  return /^(?:invert|feather|grow|expand|shrink|contract|smooth|soften|save|refine|fill|copy)\b/u.test(said) ? said.replace(it, 'the selection') : null;
}
