import { useState } from 'react';

import { COLOR_CHANNEL_MAX, COLOR_CHANNEL_MIN, colorChannels, colorFromChannels, type HsvTriple, type NumericColorFormat } from '@/lib/color/hsl';

import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from './textFieldClass';

const FIELDS: Readonly<Record<NumericColorFormat, ReadonlyArray<readonly [letter: string, name: string]>>> = {
  rgb: [['R', 'Red'], ['G', 'Green'], ['B', 'Blue']],
  hsl: [['H', 'Hue degrees'], ['S', 'Saturation percent'], ['L', 'Lightness percent']],
  lab: [['L', 'Lab lightness'], ['a', 'Lab a, green to red'], ['b', 'Lab b, blue to yellow']],
};

/**
 * The color picker's three number fields. They follow the hex field: a draft is applied on Enter or blur, Escape puts
 * it back, and Enter with nothing pending is the caller's `onDone`. Up and Down step by 1, with Shift by 10.
 */
export function ColorChannelInputs({ color, format, onChange, onDone }: {
  color: HsvTriple;
  format: NumericColorFormat;
  onChange: (next: HsvTriple) => void;
  onDone?: () => void;
}) {
  const [draft, setDraft] = useState<{ index: number; text: string } | null>(null);
  const exact = colorChannels(color, format);

  const apply = (index: number, value: number) => {
    const next: [number, number, number] = [...exact];
    next[index] = Math.min(COLOR_CHANNEL_MAX[format][index]!, Math.max(COLOR_CHANNEL_MIN[format][index]!, Math.round(value)));
    onChange(colorFromChannels(next, format, color));
  };
  const settle = () => {
    if (!draft) return;
    setDraft(null);
    const value = Number(draft.text.trim().replace(/^\u2212/, '-').replace(/[%°]$/, ''));
    if (draft.text.trim() !== '' && Number.isFinite(value) && Math.round(value) !== Math.round(exact[draft.index]!)) apply(draft.index, value);
  };

  return (
    <div className="grid grid-cols-3 gap-2" data-color-picker-channels={format}>
      {FIELDS[format].map(([letter, name], index) => {
        const drafted = draft?.index === index;
        const shown = Math.round(exact[index]!) + 0;
        return (
          <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-secondary" key={letter}>
            <span aria-hidden="true">{letter}</span>
            <input
              aria-label={name}
              aria-valuemax={COLOR_CHANNEL_MAX[format][index]}
              aria-valuemin={COLOR_CHANNEL_MIN[format][index]}
              aria-valuenow={shown}
              autoComplete="off"
              className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS}
              data-draft-active={drafted ? 'true' : undefined}
              inputMode="numeric"
              maxLength={8}
              onBlur={settle}
              onChange={(event) => setDraft({ index, text: event.target.value })}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (drafted) settle();
                  else onDone?.();
                } else if (event.key === 'Escape') {
                  if (drafted) setDraft(null);
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  const from = drafted && draft.text.trim() !== '' && Number.isFinite(Number(draft.text)) ? Number(draft.text) : shown;
                  setDraft(null);
                  apply(index, from + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1));
                }
              }}
              // A bare number is this field's own; the panel would read "123" as the hex #112233.
              onPaste={(event) => { if (/^\s*-?\d+(?:\.\d+)?[%°]?\s*$/.test(event.clipboardData.getData('text'))) event.stopPropagation(); }}
              role="spinbutton"
              spellCheck={false}
              type="text"
              value={drafted ? draft.text : shown}
            />
          </label>
        );
      })}
    </div>
  );
}
