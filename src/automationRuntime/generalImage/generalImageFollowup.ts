import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

export type GeneralImageFollowup = Readonly<{ kind: 'blend'; delta: number }> | Readonly<{ kind: 'retry' | 'undo' | 'refine' }>;

/** Only whole-result strength words are local; object size, colour and placement need an engine pass. */
export function classifyGeneralImageFollowup(text: string): GeneralImageFollowup {
  const words = text.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ').replace(/^please /u, '').replace(/ please$/u, '');
  if (/^(undo( that| this| the last (edit|step|change))?|go back( one step)?|previous step|revert( that| the last change)?)$/u.test(words)) return { kind: 'undo' };
  if (/^(try again|again|retry|another (try|attempt)|one more try|redo( it| that)?|give it another try)$/u.test(words)) return { kind: 'retry' };
  if (/^(a (bit|little)( bit)? |slightly )?(less|more)( intense| intensity| strength| effect)?$/u.test(words)
    || /^(lessen|reduce|increase) (the )?(effect|strength|intensity)$/u.test(words)
    || /^(tone|dial) it (down|up)( a (bit|little))?$/u.test(words)) {
    return { kind: 'blend', delta: /less|reduce|lessen|down/u.test(words) ? -0.1 : 0.1 };
  }
  return { kind: 'refine' };
}

/** Straight-alpha colour interpolates in linear light; no canvas conversion touches the source bytes. */
export function blendGeneralImageResult(source: GeneralImagePixels, result: GeneralImagePixels, strength: number): GeneralImagePixels | null {
  if (!Number.isFinite(strength) || strength < 0 || strength > 1 || source.width !== result.width || source.height !== result.height) return null;
  if (strength === 0) return source;
  if (strength === 1) return result;
  const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(result);
  if (!before || !after) return null;
  const linear = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
  for (let offset = 0; offset < before.length; offset += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const index = offset + channel;
      if (before[index] !== after[index]) before[index] = Math.round(255 * linearToSrgbChannel(linear[before[index]!]! * (1 - strength) + linear[after[index]!]! * strength));
    }
    before[offset + 3] = Math.round(before[offset + 3]! * (1 - strength) + after[offset + 3]! * strength);
  }
  return encodeGeneralImagePixels(source.width, source.height, before);
}

export function generalImageFollowupGoal(request: string, reply: string, retry: boolean): string {
  if (retry) return request;
  return `Previous request: ${request}\nFollow-up: ${reply}\nThe source is the previous result, now the working photo. Refine it rather than restarting. Preserve everything not requested, and keep the same permitted area.`;
}
