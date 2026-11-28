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

/** Keep the original noun for labels and attribute checks. Detector aliases name visible shapes. */
export function markDetectorPrompts(noun: string, scoped: boolean): readonly string[] {
  const head = noun.split(/\s+(?:on|of|from|in|over|near|at|with)\s+/i, 1)[0]!.toLowerCase().trim();
  if (!isMarkOrOverlayNoun(head)) return [noun];
  const colour = /\b(red|green|blue|yellow|orange|purple|white|black|gr[ae]y|pink|gold|silver)\b/.exec(head)?.[0];
  let aliases: string[];
  if (/\b(?:numbers?|digits?)\b/.test(head)) aliases = ['number', 'digits'];
  else if (/\b(?:price\s+tags?|tags?)\b/.test(head)) aliases = ['price tag', 'sticker'];
  else if (/\b(?:stickers?|decals?)\b/.test(head)) aliases = ['sticker', 'label'];
  else if (/\b(?:logos?|badges?|emblems?)\b/.test(head)) aliases = ['logo', 'badge'];
  else if (/\b(?:labels?|stamps?|seals?)\b/.test(head)) aliases = [/\blabels?\b/.test(head) ? 'label' : 'stamp', 'sticker'];
  else if (isOverlayNoun(head)) aliases = /\bcaptions?\b/.test(head)
    ? ['caption', 'watermark', 'words'] : ['watermark', 'words', 'letters'];
  else if (/\bengravings?\b/.test(head)) aliases = ['engraving', 'letters'];
  else return [noun];
  if (!scoped && !isOverlayNoun(head)) {
    // An unbounded badge search must not reinterpret every logo as the requested badge.
    if (!/\b(?:logos?|numbers?|digits?)\b/.test(head) || /\b(?:badges?|emblems?)\b/.test(head)) return [noun];
    aliases = aliases.slice(0, 1);
  }
  const coloured = colour && !isOverlayNoun(head) && !/\b(?:numbers?|digits?)\b/.test(head)
    ? [`${colour} ${aliases[0]}`] : [];
  return [...new Set([...coloured, ...aliases, noun])];
}

export function overlapsMarkEvidence(alpha: Uint8Array, evidence: Uint8Array): boolean {
  let area = 0;
  let intersection = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]! < 128) continue;
    area++;
    if (evidence[i]! >= 128) intersection++;
  }
  return intersection >= 4 && intersection >= area * 0.2;
}
