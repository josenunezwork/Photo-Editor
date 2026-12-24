import { useRef, useState } from 'react';

import { clsx } from 'clsx';

import { COLOR_CHANNEL_MAX, COLOR_CHANNEL_MIN, colorChannels, colorFromChannels, type HsvTriple, type NumericColorFormat } from '@/lib/color/hsl';

import { useLabelScrub } from './labelScrub';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from './textFieldClass';

const FIELDS: Readonly<Record<NumericColorFormat, ReadonlyArray<readonly [letter: string, name: string]>>> = {
  rgb: [['R', 'Red'], ['G', 'Green'], ['B', 'Blue']],
  hsl: [['H', 'Hue degrees'], ['S', 'Saturation percent'], ['L', 'Lightness percent']],
  lab: [['L', 'Lab lightness'], ['a', 'Lab a, green to red'], ['b', 'Lab b, blue to yellow']],
};

/** The color picker's three number fields. */
export function ColorChannelInputs({ color, format, onChange, onConfirm, onDone }: {
  color: HsvTriple;
  format: NumericColorFormat;
  onChange: (next: HsvTriple) => void;
  onConfirm?: () => void;
  onDone?: () => void;
}) {
  const exact = colorChannels(color, format);
  return (
    <div className="grid min-w-0 flex-1 grid-cols-3 gap-2" data-color-picker-channels={format}>
      {FIELDS[format].map(([letter, name], index) => (
        <ColorNumberField
          key={letter}
          letter={letter}
          max={COLOR_CHANNEL_MAX[format][index]!}
          min={COLOR_CHANNEL_MIN[format][index]!}
          name={name}
          onChange={(value) => {
            const next: [number, number, number] = [...exact];
            next[index] = value;
            onChange(colorFromChannels(next, format, color));
          }}
          onConfirm={onConfirm}
          onDone={onDone}
          value={exact[index]!}
        />
      ))}
    </div>
  );
}

/**
 * One whole-number field with a letter to drag. It follows the hex field: a typed draft is applied on Enter or blur,
 * Escape puts it back, and Enter with nothing pending is the caller's `onDone`. Up and Down step by 1, with Shift by 10.
 * Dragging the letter applies every step, and Escape then puts back the value the drag began with.
 */
export function ColorNumberField({ className, letter, max, min, name, onChange, onConfirm, onDone, value }: {
  className?: string;
  letter: string;
  max: number;
  min: number;
  name: string;
  onChange: (value: number) => void;
  /** Enter took what was typed or dragged; runs after its `onChange`. */
  onConfirm?: () => void;
  onDone?: () => void;
  value: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const scrubbedFrom = useRef<number | null>(null);
  const scrub = useLabelScrub(input, true);
  const shown = Math.round(value) + 0;

  const apply = (next: number) => onChange(Math.min(max, Math.max(min, Math.round(next))));
  /** True when the field held a value to take. */
  const settle = (): boolean => {
    const scrubbed = scrubbedFrom.current !== null;
    scrubbedFrom.current = null;
    if (draft === null) return false;
    setDraft(null);
    const typed = Number(draft.trim().replace(/^\u2212/, '-').replace(/[%°]$/, ''));
    if (scrubbed) return true;
    if (draft.trim() === '' || !Number.isFinite(typed)) return false;
    if (Math.round(typed) !== shown) apply(typed);
    return true;
  };

  return (
    <label className={clsx('flex min-w-0 items-center gap-1 text-[11px] text-secondary', className)}>
      <span aria-hidden="true" className="grid h-7 min-w-3 shrink-0 cursor-ew-resize touch-none select-none place-items-center hover:text-primary" {...scrub}>{letter}</span>
      <input
        aria-label={name}
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={shown}
        autoComplete="off"
        className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS}
        data-draft-active={draft !== null ? 'true' : undefined}
        inputMode="numeric"
        max={max}
        maxLength={8}
        min={min}
        onBlur={settle}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (!event.target.hasAttribute('data-scrubbing')) return;
          scrubbedFrom.current ??= value;
          apply(Number(text));
        }}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (draft === null) onDone?.();
            else if (settle()) onConfirm?.();
          } else if (event.key === 'Escape') {
            if (scrubbedFrom.current !== null) apply(scrubbedFrom.current);
            scrubbedFrom.current = null;
            setDraft(null);
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const from = draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft)) ? Number(draft) : shown;
            setDraft(null);
            apply(from + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1));
          }
        }}
        // A bare number is this field's own; the panel would read "123" as the hex #112233.
        onPaste={(event) => { if (/^\s*-?\d+(?:\.\d+)?[%°]?\s*$/.test(event.clipboardData.getData('text'))) event.stopPropagation(); }}
        ref={input}
        role="spinbutton"
        spellCheck={false}
        type="text"
        value={draft ?? shown}
      />
    </label>
  );
}
