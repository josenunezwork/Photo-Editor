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

const MARKED_AREA_REMOVAL = /^(?:remove|erase|delete|get rid of|wipe out) (?:(?:this|that|it)|(?:(?:the|this|that) )?(?:(?:marked|brushed|small|red) )*(?<noun>mark|stamp|label|sticker|note|writing|caption|logo|watermark|text|lettering|words|area))(?: here| (?:in|from) (?:this|the marked|the brushed) area)?$/u;

export function readMarkRemovalRequest(words: string, context: MarkRemovalReadingContext = {}): MarkRemovalRequest | null {
  // The repair already proves the complement of its footprint, so only an explicit keep-the-rest
  // clause can travel with it. Other requested changes or independently named protections still need review.
  const text = stripConversationalEdgesV1(words).replace(KEEP_REST, '').trim();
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

function readNamedMarkRemoval(text: string): MarkRemovalRequest | null {
  const target = readRetouchRemoveTarget(text)?.target;
  if (target !== 'logo' && target !== 'watermark' && target !== 'text') return null;
  const corner = /\b((?:top|bottom)[- ](?:left|right))\b/u.exec(text)?.[1]?.replace(' ', '-') as BrandMarkCorner | undefined;
  const supported = /^(?:remove|erase|delete|retouch|clean up|get rid of|take off|wipe(?: out)?) (?:(?:the|a|this|that) )?(?:(?:small|little|tiny|red|promotional|promo|corner|overlay|(?:top|bottom)[- ](?:left|right)) )*(?:logo|watermark(?: text)?|text|lettering|words)(?: (?:in|from|on|at|near) (?:(?:the|this) )?(?:(?:top|bottom)[- ](?:left|right)(?: corner)?|corner|margin|background|photo|image))?$/u.test(text);
  return { target, corner: corner ?? null, cornerOnly: /\bcorner\b/u.test(text) || corner !== undefined,
    red: /\bred\b/u.test(text), supported };
}
