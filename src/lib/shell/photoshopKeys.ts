import type { BlendMode } from '@/model/types';

// What a hand trained on Photoshop types that the keymap has no table for: blend-mode letters and two-digit
// percentages. Start-up code: `keymap.ts` reads it.

/** The letter Photoshop gives each blend mode, held with Shift and Option. */
const BLEND_MODE_LETTERS: Readonly<Partial<Record<string, BlendMode>>> = {
  n: 'normal', i: 'dissolve', k: 'darken', m: 'multiply', b: 'color-burn', a: 'linear-burn', g: 'lighten', s: 'screen',
  d: 'color-dodge', w: 'addition', o: 'overlay', f: 'soft-light', h: 'hard-light', v: 'vivid-light', j: 'linear-light',
  z: 'pin-light', l: 'hard-mix', e: 'difference', x: 'exclusion', u: 'hue', t: 'saturation', c: 'color', y: 'luminosity',
  p: 'pass-through',
};

export function blendModeForLetter(letter: string): BlendMode | null {
  return BLEND_MODE_LETTERS[letter] ?? null;
}

const SECOND_DIGIT_MS = 500;

/** One digit in tens, 0 as 100%. */
export const singleDigitPercent = (digit: number): number => (digit === 0 ? 100 : digit * 10);

/**
 * Reads the digits typed for a tool's percentage: one is tens, a second within half a second for the same `use` makes a
 * two-digit figure, and a held key counts once (null). Never below 1%, where the tool would seem broken.
 */
export function createToolDigits(): (use: string, digit: number, repeat: boolean) => number | null {
  let first: { use: string; digit: number; at: number } | null = null;
  return (use, digit, repeat) => {
    if (repeat) return null;
    const now = Date.now();
    if (first && first.use === use && now - first.at <= SECOND_DIGIT_MS) {
      const percent = first.digit * 10 + digit;
      first = null;
      return Math.max(1, percent);
    }
    first = { use, digit, at: now };
    return singleDigitPercent(digit);
  };
}
