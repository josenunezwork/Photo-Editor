import { normalizeHexColor } from '@/lib/color/color';

export const EFFECT_COLOR_TEXT_LIMIT = 32;
export function boundedEffectColorText(value: string): string {
  return value.length <= EFFECT_COLOR_TEXT_LIMIT ? value : '';
}
export function reviewedEffectColor(value: string): string | null {
  return value.length <= EFFECT_COLOR_TEXT_LIMIT ? normalizeHexColor(value) : null;
}
