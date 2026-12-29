import { readProductInFrameWish } from './productInFrame';

const PHOTO_SIZE = /\b(?:wide|high|tall|the size)$|^(?:\d+(?:\.\d+)? ?(?::|by|x|×) ?\d+(?:\.\d+)?|square)$/u;
const HAS_A_SIZE = /\b(?:crop|cut|square|size|resize|scale|wide|high|tall|width|height|canvas|borders?|frame|margins?|padding|space|room|save|export|download|guide|rectangle|transform)\b/iu;
/** "1200 wide", "4 by 5" and "half the size" are a wish of their own after a blur, and a new value after a crop or a size. */
export const saysSizeOfPhoto = (said: string, before: string): boolean => PHOTO_SIZE.test(said) && !HAS_A_SIZE.test(before);

/**
 * "Feather it" after "select the sky", "hide it" after "add some text": the sentence with the thing said out. Null when
 * the words are about the whole photo, about framing the product in its mask, or about what was cut out ("put it on
 * white") and not about the selection.
 */
export function aboutTheThing(said: string, thing: string): string | null {
  const it = /\b(?:it|them|that|this|the copy)\b/u;
  if (!it.test(said) || /^(?:save|export|download|print|share|resize|crop|undo)\b/u.test(said)) return null;
  if ((thing === 'layer' || thing === 'mask') && readProductInFrameWish(said, { hasBackgroundMask: true }) !== null) return null;
  if (thing !== 'selection') return said.replace(it, `the ${thing}`);
  // Only the pixels inside go; "delete the selection" is heard as taking the marking itself away.
  if (/^(?:delete|erase|remove|cut) \S+(?: out| away)?$/u.test(said)) return 'cut pixels';
  return /^(?:invert|feather|grow|expand|shrink|contract|smooth|soften|save|refine|fill|copy)\b/u.test(said) ? said.replace(it, 'the selection') : null;
}
