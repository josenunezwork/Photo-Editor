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

export function readMarkRemovalRequest(words: string): MarkRemovalRequest | null {
  const target = readRetouchRemoveTarget(words)?.target;
  if (target !== 'logo' && target !== 'watermark' && target !== 'text') return null;
  const text = stripConversationalEdgesV1(words);
  const corner = /\b((?:top|bottom)[- ](?:left|right))\b/u.exec(text)?.[1]?.replace(' ', '-') as BrandMarkCorner | undefined;
  const supported = /^(?:remove|erase|delete|retouch|clean up|get rid of|take off|wipe(?: out)?) (?:(?:the|a|this|that) )?(?:(?:small|tiny|red|promotional|promo|corner|overlay|top[- ]left|top[- ]right|bottom[- ]left|bottom[- ]right) )*(?:logo|watermark|text|lettering|words)(?: (?:in|from|on|at|near) (?:the |this )?(?:(?:(?:top|bottom)[- ](?:left|right)(?: corner)?|corner|margin|background|photo|image)))?$/u.test(text);
  return { target, corner: corner ?? null, cornerOnly: /\bcorner\b/u.test(text) || corner !== undefined,
    red: /\bred\b/u.test(text), supported };
}
