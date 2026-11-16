import type { TextFormatPatch, TextRunFormatChange } from '@/lib/text/textRunFormatting';

export const TEXT_FORMAT_NUMBERS = {
  fontSize: { min: 6, max: 400, fallback: 48, step: 1 },
  fontWeight: { min: 1, max: 1000, fallback: 400, step: 1 },
  fontStretch: { min: 50, max: 200, fallback: 100, step: 1 },
  letterSpacing: { min: -20, max: 80, fallback: 0, step: 0.5 },
} as const;
export type TextFormatNumber = keyof typeof TEXT_FORMAT_NUMBERS;
export interface TextFormatDraft {
  readonly color: string | null;
  readonly fontFamily: string | null;
  readonly fontSize: string | null;
  readonly fontWeight: string | null;
  readonly fontStretch: string | null;
  readonly letterSpacing: string | null;
  readonly italic: boolean | null;
  readonly defaults: boolean;
}
export const EMPTY_TEXT_FORMAT_DRAFT: TextFormatDraft = {
  color: null, fontFamily: null, fontSize: null, fontWeight: null, fontStretch: null, letterSpacing: null, italic: null, defaults: false,
};

export function textFormatChange(draft: TextFormatDraft): TextRunFormatChange | 'invalid' | 'empty' {
  if (draft.defaults) return { kind: 'defaults' };
  const style: { -readonly [K in keyof TextFormatPatch]: TextFormatPatch[K] } = {};
  if (draft.fontFamily !== null) {
    if (!draft.fontFamily.trim()) return 'invalid';
    style.fontFamily = draft.fontFamily;
  }
  if (draft.color !== null) {
    if (!/^#[0-9a-f]{6}$/i.test(draft.color)) return 'invalid';
    style.color = draft.color;
  }
  if (draft.italic !== null) style.italic = draft.italic;
  for (const field of Object.keys(TEXT_FORMAT_NUMBERS) as TextFormatNumber[]) {
    const value = draft[field];
    if (value === null) continue;
    const number = Number(value);
    const bounds = TEXT_FORMAT_NUMBERS[field];
    if (!value.trim() || !Number.isFinite(number) || number < bounds.min || number > bounds.max) return 'invalid';
    style[field] = number;
  }
  return Object.keys(style).length ? { kind: 'patch', style } : 'empty';
}
