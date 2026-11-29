import { labelComponents } from '@/lib/pixelOps/connectedComponents';

const OVERLAY_NOUN = /\b(?:texts?|lettering|promos?|words?|letters?|watermarks?|overlays?|captions?)\b/i;
const OBJECT_MARK_NOUN = /\b(?:badges?|stickers?|logos?|emblems?|labels?|tags?|stamps?|marks?|blemish(?:es)?|decals?|smudges?|engravings?|specks?|numbers?|digits?|seals?)\b/i;
const OBJECT_NUMBER = /\b(?:doors?|lockers?|panels?|panes?|drawers?|cabinets?|grilles?|vents?|handles?|locks?|hinges?|frames?|compartments?|slots?|mailboxes?|bins?|shelves)\s+number\s+\d+\b/i;
const PRODUCT_SEAL = /\b(?:door|window|lid|rubber|weather|mechanical|plumbing|shaft|oil)\s+seals?\b/i;

export function isOverlayNoun(noun: string): boolean {
  return OVERLAY_NOUN.test(noun);
}

/** A product seal can have sharp edges and high contrast without being an applied mark. */
export function isMarkOrOverlayNoun(noun: string): boolean {
  const head = noun.split(/\s+(?:on|of|from|in|over|near|at|with)\s+/i, 1)[0]!;
  const physicalMark = /\b(?:engraved|etched|printed|embossed|stamped|serial)\b/i.test(head);
  const nominal = physicalMark ? head : head.replace(OBJECT_NUMBER, '');
  return isOverlayNoun(nominal) || OBJECT_MARK_NOUN.test(nominal.replace(PRODUCT_SEAL, ''));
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
  // A broad alternate noun needs a location when it can refer to permanent branding or hardware.
  if (!scoped && !isOverlayNoun(head)) return [noun];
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


// Lettering leaves gaps inside its bounds and has more edge per pixel than compact hardware.
export function isTextLikeContrastCore(core: Uint8Array, width: number, height: number): boolean {
  let left = width, top = height, right = -1, bottom = -1;
  let area = 0, edges = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const on = core[i]! >= 128;
      if (x + 1 < width && on !== (core[i + 1]! >= 128)) edges++;
      if (y + 1 < height && on !== (core[i + width]! >= 128)) edges++;
      if (!on) continue;
      area++;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  }
  return area > 0 && area <= 0.75 * (right - left + 1) * (bottom - top + 1)
    && edges >= 10 * Math.sqrt(area);
}

/** Retain stroke components that the detector touches so a second red mark stays outside the edit. */
export function joinDetectedStrokes(
  detected: Uint8Array, measured: Uint8Array, width: number, height: number,
): Uint8Array {
  const { labels, components } = labelComponents(measured, width, height);
  const joined = new Uint8Array(components.length + 1);
  for (let i = 0; i < detected.length; i++) {
    if (detected[i]! >= 128 && labels[i]!) joined[labels[i]!] = 1;
  }
  return detected.map((value, i) => joined[labels[i]!] ? Math.max(value, measured[i]!) : value);
}

export function namesPrintedMark(noun: string): boolean {
  const head = noun.split(/\s+(?:on|of|from|in|over|near|at|with)\s+/i, 1)[0]!;
  return /\b(?:logos?|brands?|labels?|numbers?|digits?|serials?|engravings?|nameplates?)\b/i.test(head);
}

export function namesHardwareOrPerson(label: string): boolean {
  return /\b(?:persons?|people|faces?|hardware|locks?|keyholes?|handles?|hinges?|seals?|product parts?)\b/i.test(label);
}

export function namesProductPrint(label: string): boolean {
  return /\bnameplates?\b|\b(?:product|brand|manufacturer|printed|engraved|embossed)\s+(?:logos?|labels?|numbers?|marks?)\b/i.test(label);
}
