import type { ResolvedRunStyle } from '@/model/Layer';

import { TEXT_FORMAT_LIMITS, type TextFormatPatch } from './textRunFormatting';

/** What a type key changes, and by how many steps: the size of the letters, the room between them, or between the lines. */
export interface TextStep { readonly field: 'fontSize' | 'letterSpacing' | 'lineHeight'; readonly steps: number }

const ARROW_STEPS: Readonly<Record<string, TextStep>> = {
  ArrowLeft: { field: 'letterSpacing', steps: -1 }, ArrowRight: { field: 'letterSpacing', steps: 1 },
  ArrowUp: { field: 'lineHeight', steps: -1 }, ArrowDown: { field: 'lineHeight', steps: 1 },
};
const LINE_HEIGHT_LIMITS = [0.5, 3] as const;

/**
 * Photoshop's type keys: Shift+Cmd with > or < for the size, five steps with Option, and Option with the arrows for the
 * room between letters and lines. The arrows need selected letters: with only a caret, Option goes by word and paragraph.
 */
export function textStepOfKey(
  press: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'>, lettersSelected: boolean,
): TextStep | null {
  if (press.shiftKey && (press.metaKey || press.ctrlKey)) {
    // Option makes the key type something else, and some keyboards have < and > on a key of their own.
    const larger = press.key === '>' || press.code === 'Period';
    if (!larger && press.key !== '<' && press.code !== 'Comma') return null;
    return { field: 'fontSize', steps: (larger ? 1 : -1) * (press.altKey ? 5 : 1) };
  }
  return lettersSelected && press.altKey && !press.shiftKey && !press.metaKey && !press.ctrlKey ? ARROW_STEPS[press.key] ?? null : null;
}

const within = (value: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, value));
/** About 2%, so a headline and a caption change alike. */
const larger = (size: number) => size + Math.max(1, Math.round(size / 50));
/** The size `larger` came from: a press too many is taken back by one press the other way. */
const smaller = (size: number) => {
  const near = size - Math.max(1, Math.round(size / 50));
  return larger(near + 1) <= size ? near + 1 : near;
};

/** These letters' size or spacing after the presses; spacing goes in the half pixels its field has. */
export function steppedLetters(style: Pick<ResolvedRunStyle, 'fontSize' | 'letterSpacing'>, { field, steps }: TextStep): TextFormatPatch {
  if (field === 'letterSpacing') {
    const step = Math.max(1, Math.round(style.fontSize / 25)) / 2;
    return { letterSpacing: within(style.letterSpacing + steps * step, TEXT_FORMAT_LIMITS.letterSpacing) };
  }
  let { fontSize } = style;
  for (let left = Math.abs(steps); left > 0; left -= 1) fontSize = steps > 0 ? larger(fontSize) : smaller(fontSize);
  return { fontSize: within(Math.round(fontSize * 10) / 10, TEXT_FORMAT_LIMITS.fontSize) };
}

export function steppedLineHeight(lineHeight: number, steps: number): number {
  return within(Math.round((lineHeight + steps * 0.05) * 100) / 100, LINE_HEIGHT_LIMITS);
}
