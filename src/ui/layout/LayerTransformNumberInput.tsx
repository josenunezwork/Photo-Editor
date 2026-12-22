import { useEffect, useState, type KeyboardEvent } from 'react';

import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { scrubMultiplier } from '@/lib/shell/scrub';
import { NumberInput, type NumberInputProps } from '@/ui/primitives/NumberInput';

/** A figure typed with this field's own unit ("200px", "45°", "50%") reads as the figure; any other unit does not. */
const OWN_UNIT: Readonly<Record<string, RegExp>> = { px: /\s*px$/i, deg: /\s*(?:°|deg)$/i, '°': /\s*(?:°|deg)$/i, '%': /\s*%$/ };

interface Props extends Omit<NumberInputProps, 'value' | 'onChange' | 'onCommit' | 'labelReset'> {
  value: number;
  onCommit: (value: number) => void;
  /** Called instead of onCommit when the typed value is below `min`; the field keeps the old value. */
  onRefuseMin?: () => void;
  /** Called instead of onCommit when the typed text is not a number; the field keeps the old value. */
  onRefuseText?: () => void;
  /** Double-clicking the name returns here; the name reads brighter while the shown figure differs. */
  reset?: { readonly value: number; readonly help: string; readonly onReset: () => void };
  /** Accept arithmetic ("120+15", "*2", "/2") on commit, read against the figure the field shows. */
  math?: boolean;
}

/** Display rounding never writes back into the exact document geometry. */
export function LayerTransformNumberInput({ value, onCommit, onFocus, onRefuseMin, onRefuseText, reset, math = false, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = Math.round(value * 10) / 10;
  useEffect(() => { setDraft(null); }, [value, props.disabled]);
  const read = (typed: string): number => {
    const text = typed.trim().replace(OWN_UNIT[props.unit ?? props.label] ?? /$^/, '');
    return math ? (evaluateNumberExpression(text, shown) ?? Number.NaN) : text === '' ? Number.NaN : Number(text);
  };
  const settle = (input: HTMLInputElement) => {
    const text = input.value.trim();
    const next = read(text);
    setDraft(null);
    if (draft === null || text === '' || next === shown) return;
    if (!Number.isFinite(next)) onRefuseText?.();
    else if (props.min !== undefined && next < Number(props.min)) onRefuseMin?.();
    else onCommit(next);
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.value = String(shown);
      event.currentTarget.blur();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      // Step from the figure the field shows, so 133.3 goes to 134.3 and never 134.33333333333334.
      const current = draft === null ? shown : read(draft);
      if (!Number.isFinite(current)) return;
      const next = Math.round((current + (event.key === 'ArrowUp' ? 1 : -1) * scrubMultiplier({ alt: event.altKey, shift: event.shiftKey })) * 10) / 10;
      // Round the floor up, so an arrow never lands on a figure below `min` that Enter would refuse.
      setDraft(String(props.min === undefined ? next : Math.max(Math.ceil(Number(props.min) * 10) / 10, next)));
    }
  };
  return (
    <div className="min-w-0 [&>label]:gap-1 [&>label>span]:min-w-0">
      <NumberInput
        scrub
        {...props}
        className={props.unit ? '!pl-1' : '!px-1'}
        expression={math || undefined}
        labelReset={reset && { edited: shown !== Math.round(reset.value * 10) / 10, help: reset.help, onReset: () => { setDraft(null); reset.onReset(); } }}
        data-draft-active={draft === null ? undefined : 'true'}
        onBlur={(event) => settle(event.currentTarget)}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onFocus={onFocus}
        onKeyDown={keyDown}
        step="any"
        value={draft ?? shown}
      />
    </div>
  );
}
