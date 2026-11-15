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

const followupPreviews = new WeakMap<GeneralImagePixels, GeneralImagePixels>();
/** Fit-sized draft pixels are display-only; refinement and Keep always use the full retained source. */
export function generalImageFollowupPreview(pixels: GeneralImagePixels): GeneralImagePixels {
  if (Math.max(pixels.width, pixels.height) <= 1024) return pixels;
  const retained = followupPreviews.get(pixels);
  if (retained) return retained;
  const source = decodeGeneralImagePixels(pixels);
  if (!source) return pixels;
  const scale = 1024 / Math.max(pixels.width, pixels.height);
  const width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale));
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const from = (Math.min(pixels.height - 1, Math.floor(y / scale)) * pixels.width + Math.min(pixels.width - 1, Math.floor(x / scale))) * 4;
    const to = (y * width + x) * 4;
    bytes[to] = source[from]!; bytes[to + 1] = source[from + 1]!; bytes[to + 2] = source[from + 2]!; bytes[to + 3] = source[from + 3]!;
  }
  const preview = encodeGeneralImagePixels(width, height, bytes) ?? pixels;
  followupPreviews.set(pixels, preview); return preview;
}
