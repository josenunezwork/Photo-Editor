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
