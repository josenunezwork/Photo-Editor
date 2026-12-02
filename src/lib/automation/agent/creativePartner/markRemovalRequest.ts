import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import type { BrandMarkCorner } from '@/lib/marketplace/brandMarks';

export const MARK_REMOVAL_INITIAL_PERMILLE = 800;

export interface MarkRemovalRequest {
  /** A marked area can supply the target when the request just says “this”. */
  readonly target: 'logo' | 'watermark' | 'text' | 'mark';
  readonly corner: BrandMarkCorner | null;
  readonly cornerOnly: boolean;
  readonly red: boolean;
  readonly supported: boolean;
}

export interface MarkRemovalReadingContext {
  /** True while the person has marked an area in Ask (Brush or Point), so “this” and “here” point at it. */
  readonly markedArea?: boolean;
}

const KEEP_REST = /(?:[.,;]\s*| (?:and|but) )(?:keep|leave) (?:everything else|the rest(?: of (?:the |this )?(?:(?:locker|mailbox|product) )?(?:photo|image|picture))?) (?:exactly )?(?:unchanged|intact|the same|as it is)$/u;
/** One trailing “Keep/Preserve/Leave …” clause; its list is checked word by word before it is set aside. */
const KEEP_PARTS = /(?:[.,;]\s*| (?:and|but) )(?:keep|preserve|leave) (?<parts>.+)$/u;
// A keep list naming a mark could name the mark being erased, and one naming a place could overlap the repair.
const KEEP_MARK_WORD = /^(?:text|texts|words?|lettering|writing|captions?|taglines?|logos?|wordmarks?|slogans?|badges?|emblems?|stickers?|watermarks?|branding|marks?|stamps?)$/u;
const KEEP_PLACE_WORD = /^(?:corners?|margins?|top|bottom|upper|lower|left|right|middle|center|centre|background|foreground|position|side|sides)$/u;
// Another edit, a second keep, or a word that could point back at the mark (“it”, “the rest”) means the clause is not
// a list of protected parts.
const KEEP_EDIT_WORD = /^(?:remove|erase|delete|retouch|clean|rid|take|wipe|add|make|change|turn|brighten|darken|lighten|warm|cool|sharpen|blur|soften|smooth|recolou?r|colou?r|replace|move|crop|resize|rotate|flip|fix|paint|fill|export|save|enhance|adjust|increase|decrease|reduce|boost|saturate|desaturate|straighten|apply|put|insert|swap|edit|heal|clone|restore|keep|preserve|leave|then|also|but|it|this|that|everything|rest)$/u;
const POSITION = '(?:top|bottom|upper|lower)[- ](?:left|right)';
const DETACHED_PLACE = '(?:' + POSITION + '(?: corner| margin)?|corner|margin|background)';
const PHOTO = '(?:photo|image|picture)';
const WORDING = new RegExp('^(?:remove|erase|delete|retouch|clean up|get rid of|take off|wipe(?: out)?) '
  + '(?:(?:the|a|an|this|that) )?(?<descriptors>(?:\\S+ )*?)(?<noun>logo|badge|emblem|watermark(?: text)?|text|lettering|words)'
  + '(?: (?:in|from|on|at|near) (?:(?:the|this) )?(?:' + DETACHED_PLACE + '(?: of (?:the |this )?' + PHOTO + ')?|' + PHOTO + '))?$', 'u');
const CORNER = new RegExp('\\b' + POSITION + '\\b', 'gu');
const DESCRIPTOR = /^(?:small|little|tiny|promotional|promo|corner|overlay|red)$/u;
const COLOUR_WORD = /^(?:orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|navy|teal|silver|gold|light|dark)$/u;
const NAME_WORD = /^[\p{L}\p{N}][\p{L}\p{N}'-]*$/u;
const SCOPE_WORD = /^(?:of|the|a|an|this|that|these|those|with|without|for|to|by|from|in|on|at|off|near|over|under|around|behind|above|below|inside|outside|across|between|its|all|every|each|both|any|some|other|another|it|them|not|no|only|just|top|bottom|upper|lower|left|right|part|half|edge|rest|product|item|subject|door|front|back|side|panel|body|lid|box|package|packaging|locker|mailbox|cabinet|unit|case|wall|handle|logo|logos|badge|badges|emblem|emblems|text|watermark|watermarks)$/u;

const MARKED_AREA_REMOVAL = /^(?:remove|erase|delete|get rid of|wipe out) (?:(?:this|that|it)|(?:(?:the|this|that) )?(?:(?:marked|brushed|small|red) )*(?<noun>mark|stamp|label|sticker|note|writing|caption|logo|watermark|text|lettering|words|area))(?: here| (?:in|from) (?:this|the marked|the brushed) area)?$/u;

export function readMarkRemovalRequest(words: string, context: MarkRemovalReadingContext = {}): MarkRemovalRequest | null {
  // The repair already proves the complement of its footprint, so a keep-the-rest clause, or one trailing keep
  // clause that names only product parts, can travel with it. A keep list that names a mark, a corner, margin or other
  // position, or carries another edit still needs review, so it stays in the words and the request is not local.
  const text = stripKeptParts(stripConversationalEdgesV1(words).replace(KEEP_REST, '').trim());
  const named = readNamedMarkRemoval(text);
  if (!context.markedArea || named?.supported) return named;
  // Explicit erasure can point at the brush. Named locations and independently protected parts
  // still have to pass the normal request parser.
  const area = MARKED_AREA_REMOVAL.exec(text);
  if (!area) return named;
  const noun = area.groups?.noun ?? '';
  const target = named?.target ?? (/^(?:note|writing|caption)$/u.test(noun) ? 'text' : 'mark');
  return { target, corner: null, cornerOnly: false, red: /\bred\b/u.test(text), supported: true };
}

function stripKeptParts(text: string): string {
  const keep = KEEP_PARTS.exec(text);
  const parts = keep?.groups?.parts;
  if (!keep || !parts || /[.;:!?]/u.test(parts)) return text;
  const words = parts.split(/[\s,'-]+/u).filter(Boolean);
  if (words.some(word => KEEP_MARK_WORD.test(word) || KEEP_PLACE_WORD.test(word) || KEEP_EDIT_WORD.test(word))) return text;
  return text.slice(0, keep.index).trim();
}

function readNamedMarkRemoval(text: string): MarkRemovalRequest | null {
  const retouchTarget = readRetouchRemoveTarget(text)?.target;
  const target = retouchTarget === 'badge' || retouchTarget === 'emblem' ? 'logo' : retouchTarget;
  if (target !== 'logo' && target !== 'watermark' && target !== 'text') return null;
  const wording = WORDING.exec(text)?.groups;
  const corners = new Set(text.match(CORNER)?.map(position =>
    position.replace('upper', 'top').replace('lower', 'bottom').replace(' ', '-')));
  const corner = [...corners][0] as BrandMarkCorner | undefined;
  const descriptors = wording?.descriptors?.replace(CORNER, '').trim().split(/ +/u).filter(Boolean) ?? [];
  const extraDescriptors = descriptors.filter(word => !DESCRIPTOR.test(word));
  const names = extraDescriptors.filter(word => !COLOUR_WORD.test(word));
  // A name can describe a corner logo, but a location or a part of a logo asks for a different repair.
  const supported = wording !== undefined && corners.size < 2 && (extraDescriptors.length === 0
    || (wording.noun === 'logo' || wording.noun === 'badge' || wording.noun === 'emblem')
      && corner !== undefined && names.length <= 3
      && names.every(word => NAME_WORD.test(word) && !SCOPE_WORD.test(word.replace(/'s$/u, ''))));
  return { target, corner: corner ?? null, cornerOnly: /\bcorner\b/u.test(text) || corner !== undefined,
    red: /\bred\b/u.test(text), supported };
}
