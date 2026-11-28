const OVERLAY_NOUN = /\b(?:texts?|lettering|promos?|words?|letters?|watermarks?|overlays?|captions?)\b/i;
const OBJECT_MARK_NOUN = /\b(?:badges?|stickers?|logos?|emblems?|labels?|tags?|stamps?|marks?|blemish(?:es)?|decals?|smudges?|engravings?|specks?|numbers?|digits?|seals?)\b/i;
const PRODUCT_SEAL = /\b(?:door|window|lid|rubber|weather|mechanical|plumbing|shaft|oil)\s+seals?\b/i;

export function isOverlayNoun(noun: string): boolean {
  return OVERLAY_NOUN.test(noun);
}

/** A product seal can have sharp edges and high contrast without being an applied mark. */
export function isMarkOrOverlayNoun(noun: string): boolean {
  const head = noun.split(/\s+(?:on|of|from|in|over|near|at|with)\s+/i, 1)[0]!;
  return isOverlayNoun(head) || OBJECT_MARK_NOUN.test(head.replace(PRODUCT_SEAL, ''));
}
