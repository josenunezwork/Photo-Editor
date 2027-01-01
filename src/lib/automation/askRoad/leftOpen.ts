/**
 * What a wish leaves open for a thing that comes onto a plain new ground. Where it says no word on size or place, the thing is set as a product
 * photographer would set it (programBox/kit/setAnew.ts). Any word that may be one counts, also one of an earlier sentence: then it stays just as
 * it was, or as whoever writes the program is told to set it. In a language that these words do not know, its writer says so (`stay: true`).
 */
import type { BoxStart, ProgramBoxResult } from '@/lib/automation/programBox/programBox';

const anyOf = (...words: readonly string[]): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${words.join('|')})(?![\p{L}\p{N}])`, 'iu');
/** Its size, its place, or the frame around it. */
const SIZE_OR_PLACE = anyOf(
  String.raw`(?:re)?siz\p{L}*|larg\p{L}*|big\p{L}*|small\p{L}*|tiny|huge|tall\p{L}*|short\p{L}*|wid(?:e|er|th)|high\p{L}*|height|long\p{L}*|half|twice|double|scale\p{L}*|shrink\p{L}*|enlarg\p{L}*|grow\p{L}*|stretch\p{L}*|fill\p{L}*|full|zoom\p{L}*|clos(?:er|e-?up)|near\p{L}*|farther|further`,
  String.raw`cent(?:er|re)\p{L}*|middle|left|right|top|bottom|upper|lower|corner|edge|side|above|below|beside|between|behind|next to|in front|position\p{L}*|spot|mov(?:e|es|ed|ing)|shift\p{L}*|turn\p{L}*|rotat\p{L}*|flip\p{L}*|mirror\p{L}*|tilt\p{L}*|straight\p{L}*|level|upright|stand(?:s|ing)? (?:where|as)`,
  String.raw`fram(?:e|ed|ing)|crop\p{L}*|trim\p{L}*|margin\p{L}*|room around|space around|square|round picture|portrait|landscape|banner|story|stories|reel|format|ratio|shape|\d{1,2}\s*[:/]\s*\d{1,2}|\d{3,}(?:\s*(?:px|pixels?|x|×|by)\b.*)?`,
  'together|arrang\\p{L}*|collage|row|rows|grid',
  // In the languages that wishes come in most.
  String.raw`gr(?:ö|oe)(?:ß|ss)\p{L}*|gro(?:ß|ss)\p{L}*|klein\p{L}*|breit\p{L}*|hoch|höhe|mitte\p{L}*|links|rechts|oben|unten|stelle|platz|format|rand|tamaño|grande|pequeñ\p{L}*|centr\p{L}*|izquierda|derecha|arriba|abajo|lugar|sitio|taille|grand\p{L}*|petit\p{L}*|milieu|gauche|droite|haut|bas|place exacte|dimension\p{L}*|grandezza|piccol\p{L}*|sinistra|destra|posizione|tamanho|pequen\p{L}*|esquerda|direita`,
);
/** All but the ground stays as it is, in so many words. */
const ALL_STAYS = [
  anyOf('same', 'unchanged', 'untouched', 'as is', 'nothing else', 'alone', 'gleich\\p{L}*', 'genauso', 'sonst nichts', 'unverändert', 'igual\\p{L}*', 'mism[oa]s?', 'nada más', 'même\\p{L}*', 'rien d.autre', 'stess[oaie]', 'mesm[oa]s?'),
  /\b(?:as|where|how|like) (?:it|they|she|he|that|this|the [\p{L} ]{1,30}?) (?:is|are|was|were|stands?|lies|hangs|sits)\b/iu,
  /\b(?:only|just)\b(?: \p{L}+)? (?:the |its |this |a new )?(?:back-?ground|ground|backdrop)\b/iu,
  /\b(?:don['’]?t|do not|never|without) (?:\p{L}+ )?(?:chang|touch|mov|alter|edit)\p{L}*/iu,
  /\b(?:stays?|staying|keeps?|keeping|leaves?|leaving|preserve|original)\b/iu,
  /\b(?:bleib|lass|behalt)\p{L}*|\b(?:deja|mant(?:én|en)\p{L}*|garde\p{L}*|laisse\p{L}*|lascia\p{L}*|manti?en\p{L}*)\b/iu,
];
/** What a keeping is of, where it is of light or color alone: then the thing may still be set anew, in the light it has. */
const LIGHT = String.raw`(?:the |its |their |that |all )*(?:\p{L}+ )?(?:light(?:ing)?|colou?rs?|tones?|brightness|white balance|shine|reflections?)(?: (?:and|or) (?:the |its )?(?:light(?:ing)?|colou?rs?|tones?|brightness))?`;
const KEEPS_LIGHT = new RegExp(String.raw`\b(?:keep|leave|preserve|same|original|(?:don['’]?t|do not|without) (?:chang|touch|alter)\p{L}*)\b (?:the same )?${LIGHT}(?:,? (?:as (?:it is|they are|is)|unchanged|the same|alone))?|${LIGHT} (?:must |should )?(?:stays?|remains?)(?: (?:the same|unchanged|as (?:it is|they are|is)))?`, 'giu');
/** It wants another light or color itself: what it gets then is what was asked for, and nothing beside it. */
const ABOUT_LIGHT = /\b(?:bright\p{L}*|dark(?:er|en\p{L}*)|light(?:er|en\p{L}*)|warm\p{L}*|cool\p{L}*|contrast|expos\p{L}*|satur\p{L}*|tint\p{L}*|re-?colou?r\p{L}*|dye|moody|black (?:and|&) white)\b|\b(?:heller|dunkler|wärmer|kühler)\b/iu;

/** “The small jar on white”: a word for the thing, not for what becomes of it. */
const KIND = /\b(the|this|that|these|those|our|my) (?:little|small|tiny|large|big|huge|tall|long|short|high|wide|full) (?=\p{L})(?!siz|version|one\b)/giu;

/** Whether it asks for something to stay, or to be again, as it was. */
export const asksToKeep = (words: string): boolean => words.search(KEEPS_LIGHT) >= 0 || ALL_STAYS.some((one) => one.test(words));
/** Null where a thing stays just where and as large as it is. */
export function leftOpen(wish: string): NonNullable<BoxStart['leftOpen']> | null {
  const words = wish.replaceAll(/#[\da-f]{3,8}\b/giu, ' ').replaceAll(KIND, '$1 '), rest = words.replaceAll(KEEPS_LIGHT, ' ');
  if (SIZE_OR_PLACE.test(rest) || ALL_STAYS.some((one) => one.test(rest))) return null;
  return { light: rest === words && !ABOUT_LIGHT.test(words) };
}

const SEEN = 0.05, MOVED = 0.02;
/** For the person, in one line: what was done to a thing beyond their words, and how to have it back. Null when nothing was. */
export function setAnewSaid(results: readonly ProgramBoxResult[]): string | null {
  const set = results.flatMap((one) => (one.kind === 'picture' ? one.laid?.flatMap(({ anew }) => anew ?? []) ?? [] : []))[0];
  if (!set) return null;
  const isSized = Math.abs(set.larger - 1) >= SEEN, isSet = isSized || set.moved >= MOVED, isLit = set.brighter >= 1 + SEEN;
  if (!isSet && !isLit) return null;
  const how = [isSet ? `${isSized ? `${set.larger > 1 ? 'larger' : 'a little smaller'} and ` : ''}in the middle` : '', isLit ? 'a little brighter' : ''].filter(Boolean).join(', and ');
  return `On the new ground it is ${how} now. To have that back, say ${[isSet ? '“keep its size and place”' : '', isLit ? '“keep the light”' : ''].filter(Boolean).join(' or ')}.`;
}
