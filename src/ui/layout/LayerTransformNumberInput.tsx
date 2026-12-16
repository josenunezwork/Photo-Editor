import { useEffect, useState, type KeyboardEvent } from 'react';

import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { NumberInput, type NumberInputProps } from '@/ui/primitives/NumberInput';

interface Props extends Omit<NumberInputProps, 'value' | 'onChange' | 'onCommit'> {
  value: number;
  onCommit: (value: number) => void;
  /** Called instead of onCommit when the typed value is below `min`; the field keeps the old value. */
  onRefuseMin?: () => void;
  /** Accept arithmetic ("120+15", "*2", "/2") on commit, read against the figure the field shows. */
  math?: boolean;
}

/** Display rounding never writes back into the exact document geometry. */
export function LayerTransformNumberInput({ value, onCommit, onFocus, onRefuseMin, math = false, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = Math.round(value * 10) / 10;
  useEffect(() => { setDraft(null); }, [value, props.disabled]);
  const settle = (input: HTMLInputElement) => {
    const text = input.value.trim();
    const next = math ? (evaluateNumberExpression(text, shown) ?? Number.NaN) : Number(text);
    setDraft(null);
    if (draft === null || text === '' || !Number.isFinite(next) || next === shown) return;
    if (props.min !== undefined && next < Number(props.min)) onRefuseMin?.();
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
      const current = draft === null ? shown : math ? (evaluateNumberExpression(draft, shown) ?? Number.NaN) : Number(draft);
      if (!Number.isFinite(current)) return;
      const next = Math.round((current + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1)) * 10) / 10;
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
