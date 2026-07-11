import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { clsx } from 'clsx';

import { isScrubGesture, scrubValue } from '@/lib/scrub';

import { Tooltip } from './Tooltip';

interface ScrubValueProps {
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  defaultValue?: number;
  label: string;
  disabled?: boolean;
  className?: string;
  /** Formats the value for display (and the aria-valuetext). Defaults to a trimmed decimal. */
  format?: (value: number) => string;
  /** Opens the host's preview transaction — called only once a real scrub begins. */
  begin: () => void;
  /** Live preview during the gesture. */
  preview: (value: number) => void;
  /** Commits the transaction opened by begin(). */
  commit: () => void;
}

function defaultFormat(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/**
 * A draggable numeric readout ("scrubby slider"): horizontal drag scrubs the value
 * (Shift = coarse ×10, Alt = fine ×0.1), double-click resets to `defaultValue`, and
 * arrow keys nudge for keyboard users. `begin`/`preview`/`commit` are the host's preview
 * transaction; `begin` fires only once a real scrub starts, so plain clicks and
 * double-clicks never open a stray transaction. stopPropagation on pointer-down lets this
 * live inside a container that also starts a transaction on pointer-down (e.g. a slider box).
 */
export function ScrubValue({
  value,
  min,
  max,
  step,
  suffix = '',
  defaultValue,
  label,
  disabled = false,
  className,
  format = defaultFormat,
  begin,
  preview,
  commit,
}: ScrubValueProps) {
  const dragRef = useRef<{ startX: number; startValue: number; scrubbing: boolean } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const handlePointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (disabled || event.button !== 0) {
      return;
    }

    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startValue: value, scrubbing: false };
  };

  const handlePointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;

    if (!drag) {
      return;
    }

    const deltaX = event.clientX - drag.startX;

    if (!drag.scrubbing) {
      if (!isScrubGesture(deltaX, 0)) {
        return;
      }

      drag.scrubbing = true;
      setScrubbing(true);
      begin();
    }

    preview(scrubValue(drag.startValue, deltaX, { step, min, max }, { shift: event.shiftKey, alt: event.altKey }));
  };

  const endDrag = (event: PointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;

    if (!drag) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (drag.scrubbing) {
      commit();
      setScrubbing(false);
    }

    dragRef.current = null;
  };

  const resetToDefault = () => {
    if (disabled || defaultValue === undefined) {
      return;
    }

    begin();
    preview(defaultValue);
    commit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (disabled) {
      return;
    }

    const stepAmount = step * (event.shiftKey ? 10 : 1);
    let next: number | null = null;

    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      next = value + stepAmount;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      next = value - stepAmount;
    } else if (event.key === 'Home') {
      next = min;
    } else if (event.key === 'End') {
      next = max;
    }

    if (next === null) {
      return;
    }

    event.preventDefault();
    begin();
    preview(clampValue(next, min, max));
    commit();
  };

  const display = format(value) + suffix;
  const resetHint = defaultValue === undefined ? '' : ' · double-click to reset to ' + format(defaultValue) + suffix;

  const readout = (
    <span
      aria-disabled={disabled || undefined}
      aria-label={label + ' value'}
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={value}
      aria-valuetext={display}
      className={clsx(
        'numeric focus-ring select-none rounded px-1 tabular-nums transition-colors duration-150 ease-pro',
        disabled
          ? 'cursor-not-allowed text-muted'
          : 'cursor-ew-resize hover:bg-hover hover:text-primary',
        scrubbing ? 'bg-hover text-primary' : 'text-secondary',
        className,
      )}
      onDoubleClick={resetToDefault}
      onKeyDown={handleKeyDown}
      onPointerCancel={endDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      role="slider"
      tabIndex={disabled ? -1 : 0}
    >
      {display}
    </span>
  );

  if (disabled) {
    return readout;
  }

  return (
    <Tooltip content={'Drag to scrub' + resetHint} side="left">
      {readout}
    </Tooltip>
  );
}
