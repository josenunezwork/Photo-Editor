import { useState } from 'react';

import { NumberInput } from '@/ui/primitives/NumberInput';

/** One number of the crop box. Its own file: the drag geometry is start-up code, and number fields load with the first panel. */
export function CropGeometryInput({
  accessibleLabel,
  disabled = false,
  invalidReasonId,
  label,
  max,
  min = 0,
  onClamp,
  onRefuse,
  onValue,
  value,
}: {
  accessibleLabel: string;
  disabled?: boolean;
  /** Set while the typed number is refused: the id of the line that says why. */
  invalidReasonId?: string;
  label: string;
  max: number;
  /** The smallest number the box can hold: 0 for a position, 1 for a side. */
  min?: number;
  /** A typed number above `max`: the canvas keeps `kept`, so the strip can say why. */
  onClamp?: (typed: number, kept: number) => void;
  /**
   * A typed number below `min` (a negative width). The box is left alone and the
   * field keeps the text: forwarding it would redraw the field as the clamped
   * number mid-typing, so "-10" collapsed the crop to 1 px and then read "10".
   */
  onRefuse?: (typed: number) => void;
  onValue: (value: number) => void;
  value: number;
}) {
  const [unfinishedText, setUnfinishedText] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // A box drag or handle move replaces the value from outside: an unfocused
  // draft no longer describes the crop, so the field shows the box again.
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    if (!focused && unfinishedText !== null) setUnfinishedText(null);
  }

  return (
    <div className="shrink-0 [&>label]:gap-1 [&>label>span]:min-w-0">
      <NumberInput
        aria-describedby={invalidReasonId}
        aria-invalid={invalidReasonId ? true : undefined}
        aria-label={accessibleLabel}
        className="!w-14 !px-1.5"
        disabled={disabled}
        label={label}
        max={max}
        min={min}
        onBlur={() => {
          setFocused(false);
          setUnfinishedText(null);
        }}
        onChange={(event) => {
          const nextValue = event.currentTarget.valueAsNumber;

          if (Number.isFinite(nextValue) && nextValue < min) {
            setUnfinishedText(event.currentTarget.value);
            onRefuse?.(nextValue);
          } else if (Number.isFinite(nextValue)) {
            setUnfinishedText(null);
            if (nextValue > max) onClamp?.(nextValue, max);
            onValue(nextValue);
          } else {
            setUnfinishedText(event.currentTarget.value);
          }
        }}
        onFocus={(event) => { setFocused(true); event.currentTarget.select(); }}
        onKeyDown={(event) => {
          // The browser steps by one whatever is held; Shift is ten here as in every other number field.
          if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing
            || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          const field = event.currentTarget;
          const typed = field.valueAsNumber;
          const next = Math.min(max, Math.max(min, (Number.isFinite(typed) ? typed : value) + (event.key === 'ArrowUp' ? 10 : -10)));
          if (field.value === String(next)) return;
          // Typed into the field, so the strip drops an old reason and the box follows as for any other edit.
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, String(next));
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }}
        step={1}
        value={unfinishedText ?? value}
      />
    </div>
  );
}
