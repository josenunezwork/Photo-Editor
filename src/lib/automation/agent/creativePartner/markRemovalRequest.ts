import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import type { BrandMarkCorner } from '@/lib/marketplace/brandMarks';

export const MARK_REMOVAL_INITIAL_PERMILLE = 800;

export interface MarkRemovalRequest {
  readonly target: 'logo' | 'watermark' | 'text';
  readonly corner: BrandMarkCorner | null;
  readonly cornerOnly: boolean;
  readonly red: boolean;
  readonly supported: boolean;
}

const KEEP_REST = /(?:[.,;]\s*| (?:and|but) )(?:keep|leave) (?:everything else|the rest(?: of (?:the |this )?(?:(?:locker|mailbox|product) )?(?:photo|image|picture))?) (?:exactly )?(?:unchanged|intact|the same|as it is)$/u;

export function readMarkRemovalRequest(words: string): MarkRemovalRequest | null {
  // The repair already proves the complement of its footprint, so only an explicit keep-the-rest
  // clause can travel with it. Other requested changes or independently named protections still need review.
  const text = stripConversationalEdgesV1(words).replace(KEEP_REST, '').trim();
  const target = readRetouchRemoveTarget(text)?.target;
  if (target !== 'logo' && target !== 'watermark' && target !== 'text') return null;
  const corner = /\b((?:top|bottom)[- ](?:left|right))\b/u.exec(text)?.[1]?.replace(' ', '-') as BrandMarkCorner | undefined;
  const supported = /^(?:remove|erase|delete|retouch|clean up|get rid of|take off|wipe(?: out)?) (?:(?:the|a|this|that) )?(?:(?:small|little|tiny|red|promotional|promo|corner|overlay|(?:top|bottom)[- ](?:left|right)) )*(?:logo|watermark(?: text)?|text|lettering|words)(?: (?:in|from|on|at|near) (?:(?:the|this) )?(?:(?:top|bottom)[- ](?:left|right)(?: corner)?|corner|margin|background|photo|image))?$/u.test(text);
  return { target, corner: corner ?? null, cornerOnly: /\bcorner\b/u.test(text) || corner !== undefined,
    red: /\bred\b/u.test(text), supported };
}
