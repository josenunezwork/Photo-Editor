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
/** One trailing “Keep/Preserve/Leave …” clause; it is set aside only when every word in it is on the allowlists below. */
const KEEP_PARTS = /(?:[.,;]\s*| (?:and|but) )(?:keep|preserve|leave) (?<parts>.+)$/u;
// An allowlist, not a denylist: an unknown word (“signage”, “brand”, “image”, “whiter”, “out”) may name a mark, a
// place, or a second edit, so it keeps the clause in the words and the request goes to review.
const KEEP_PART_NOUN = /^(?:doors?|banks?|columns?|cabinets?|outlines?|faces?|slots?|locks?|hardware|seams?|pedestals?|bases?|finish|handles?|pulls?|knobs?|latch(?:es)?|hinges?|keypads?|vents?|grilles?|frames?|trims?|panels?|bodies|body|boxes|box|posts?|compartments?|lockers?|mailboxes|mailbox|cubbies|cubby|shelves|shelf|drawers?|numbering|plates?|bezels?|fittings?|edges?|reflections?|lines?)$/u;
/** Plain colours and materials of a part, sizes, counts, and a few states that only preserve (“crisp”). */
const KEEP_PART_MODIFIER = /^(?:black|white|gr[ae]y|silver|brass|bronze|chrome|steel|stainless|aluminium|aluminum|metal|sandstone|beige|tan|red|blue|green|yellow|brown|tall|short|narrow|wide|small|large|big|open|closed|keyed|combination|replacement|visible|original|parcel|outer|inner|two|three|four|five|six|seven|eight|nine|ten|crisp|intact|unchanged)$/u;
const KEEP_GLUE_WORD = /^(?:the|a|an|and|all|every|both|each|of)$/u;
/** Compound parts whose first word alone could name a mark or a place (“name”, “number”, “label”). */
const KEEP_COMPOUND: ReadonlyMap<string, RegExp> = new Map([
  ['name', /^plates?$/u], ['number', /^(?:tags?|plates?)$/u], ['identifying', /^tags?$/u], ['label', /^slots?$/u],
  ['mail', /^slots?$/u], ['connector', /^diagrams?$/u],
]);
const POSITION = '(?:top|bottom|upper|lower)[- ](?:left|right)';
const DETACHED_PLACE = '(?:' + POSITION + '(?: corner| margin)?|corner|margin|background)';
const PHOTO = '(?:photo|image|picture)';
const WORDING = new RegExp('^(?:remove|erase|delete|retouch|clean up|get rid of|take off|wipe(?: out)?) '
  + '(?:(?:the|a|an|this|that) )?(?<descriptors>(?:\\S+ )*?)(?<noun>logo|badge|emblem|watermark(?: text)?|text|lettering|words)'
  + '(?: (?:in|from|on|at|near) (?:(?:the|this) )?(?:' + DETACHED_PLACE + '(?: of (?:the |this )?' + PHOTO + ')?|' + PHOTO + '))?$', 'u');
const CORNER = new RegExp('\\b' + POSITION + '\\b', 'gu');
const DESCRIPTOR = /^(?:small|little|tiny|promotional|promo|corner|overlay|red)$/u;
const COLOUR_WORD = /^(?:orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|navy|teal|silver|gold|light|dark)$/u;
const NAME_WORD = /^[\p{L}\p{N}](?:[\p{L}\p{N}'-]|\.(?=[\p{L}\p{N}]))*[™®]?$/u;
const SCOPE_WORD = /^(?:of|the|a|an|this|that|these|those|with|without|for|to|by|from|in|on|at|off|near|over|under|around|behind|above|below|inside|outside|across|between|its|all|every|each|both|any|some|other|another|it|them|not|no|only|just|top|bottom|upper|lower|left|right|part|half|edge|rest|product|item|subject|door|front|back|side|panel|body|lid|box|package|packaging|locker|mailbox|cabinet|unit|case|wall|handle|logo|logos|badge|badges|emblem|emblems|text|watermark|watermarks)$/u;

/** The thing may go unnamed: Ask's own “Remove something…” leaves only the verb in the box, and the mark says what. */
const MARKED_AREA_REMOVAL = /^(?:remove|erase|delete|get rid of|wipe out)(?: (?:(?:this|that|it|something)|(?:(?:the|this|that) )?(?:(?:marked|brushed|small|red) )*(?<noun>mark|stamp|label|sticker|note|writing|caption|logo|watermark|text|lettering|words|area|dust|specks?|spots?|scratch(?:es)?|smudges?|stains?|blemish(?:es)?|crumbs?|hairs?|lint|dirt|object|thing)))?(?: here| (?:in|from) (?:(?:this|the marked|the brushed) area|(?:the|this|my) (?:photo|image|picture)))?$/u;

export function readMarkRemovalRequest(words: string, context: MarkRemovalReadingContext = {}): MarkRemovalRequest | null {
  // The repair already proves the complement of its footprint, so a keep-the-rest clause, or one trailing keep
  // clause whose every word names a known product part, can travel with it. Any other keep list (a mark, a corner,
  // margin or other position, another edit, or a word not on the allowlist) stays in the words and is read as before.
  const text = stripConversationalEdgesV1(words).replace(KEEP_REST, '').trim();
  const kept = stripKeptParts(text);
  const withoutKept = kept === text ? null : readNamedMarkRemoval(kept);
  if (withoutKept?.supported) return withoutKept;
  const named = readNamedMarkRemoval(text);
  if (!context.markedArea || named?.supported) return named;
  // Explicit erasure can point at the brush. Named locations and independently protected parts (including a
  // product-part keep list, which is set aside only for a named mark) still have to pass the normal request parser.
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
  const words = parts.split(/[\s,]+/u).filter(Boolean);
  let sawPart = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    const compound = KEEP_COMPOUND.get(word);
    if (compound) {
      if (!compound.test(words[index + 1] ?? '')) return text;
      index += 1;
      sawPart = true;
    } else if (KEEP_PART_NOUN.test(word)) {
      sawPart = true;
    } else if (word === 'its') {
      // “its” must point back at a part already listed, never at the mark being removed.
      if (!sawPart) return text;
    } else if (!KEEP_PART_MODIFIER.test(word) && !KEEP_GLUE_WORD.test(word)) {
      return text;
    }
  }
  return sawPart ? text.slice(0, keep.index).trim() : text;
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
