import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { clsx } from 'clsx';

import { clampFinite } from '@/lib/mathUtils';
import { isScrubGesture, scrubMultiplier, scrubValue } from '@/lib/shell/scrub';

import { Tooltip } from './Tooltip';

interface ScrubTransaction {
  preview: (value: number) => boolean;
  commit: () => boolean;
  cancel: () => boolean;
}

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
  /**
   * Replaces the visible child only. Every accessibility attribute
   * (`aria-valuenow`, `aria-valuetext`, `aria-label`) and every gesture still use
   * the formatted number, so a caller that renders the value elsewhere can put the
   * unit or the label in the grip instead of a second copy of the figure.
   */
  display?: ReactNode;
  /**
   * Drops the redundant keyboard identity where a real `Slider` for the same value
   * is rendered beside this readout: the drag and double-click gestures stay, the
   * duplicate `<label> value` tab stop goes. Default false, so every caller that
   * does not pass it emits byte-identical DOM.
   *
   * Reach the readout in a test through `[data-scrub-readout="<label>"]`, which is
   * rendered in both modes — once the role is gone it is the only handle left.
   */
  pointerOnly?: boolean;
  /** Opens the host's preview transaction — called only once a real scrub begins. */
  begin?: () => void;
  /** Live preview during the gesture. */
  preview?: (value: number) => void;
  /** Commits the transaction opened by begin(). */
  commit?: () => void;
  createGesture?: () => ScrubTransaction | null;
}

function defaultFormat(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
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
  display,
  pointerOnly = false,
  begin,
  preview,
  commit,
  createGesture,
}: ScrubValueProps) {
  const dragRef = useRef<{ startX: number; startValue: number; scrubbing: boolean; pointerId: number; handle: ScrubTransaction | null; retire?: () => void } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  useEffect(() => () => { dragRef.current?.retire?.(); dragRef.current = null; }, []);

  const handlePointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (disabled || event.button !== 0 || (createGesture && dragRef.current)) {
      return;
    }

    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startValue: value, scrubbing: false, pointerId: event.pointerId, handle: null };
  };

  const handlePointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;

    if (!drag || (createGesture && drag.pointerId !== event.pointerId)) {
      return;
    }

    const deltaX = event.clientX - drag.startX;

    if (!drag.scrubbing) {
      if (!isScrubGesture(deltaX, 0)) {
        return;
      }

      if (createGesture) {
        drag.handle = createGesture();
        if (!drag.handle) { dragRef.current = null; return; }
        const handle = drag.handle;
        const keydown = (key: globalThis.KeyboardEvent) => {
          if (dragRef.current !== drag || key.isComposing || key.defaultPrevented) return;
          const cancel = key.key === 'Escape';
          const undo = (key.metaKey || key.ctrlKey) && !key.shiftKey && !key.altKey && key.key.toLowerCase() === 'z';
          if (!cancel && !undo) return;
          dragRef.current = null; drag.retire?.(); setScrubbing(false);
          const settled = cancel ? handle.cancel() : handle.commit();
          if (cancel || !settled) { key.preventDefault(); key.stopImmediatePropagation(); }
        };
        window.addEventListener('keydown', keydown, true);
        drag.retire = () => window.removeEventListener('keydown', keydown, true);
      } else begin?.();
      drag.scrubbing = true;
      setScrubbing(true);
    }

    const next = scrubValue(drag.startValue, deltaX, { step, min, max }, { shift: event.shiftKey, alt: event.altKey });
    if (drag.handle) {
      if (!drag.handle.preview(next)) { drag.retire?.(); dragRef.current = null; setScrubbing(false); }
    } else preview?.(next);
  };

  const endDrag = (event: PointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;

    if (!drag || (createGesture && drag.pointerId !== event.pointerId)) {
      return;
    }

    dragRef.current = null;
    drag.retire?.();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (drag.scrubbing) {
      if (drag.handle) drag.handle.commit(); else commit?.();
      setScrubbing(false);
    }

    dragRef.current = null;
  };

  const resetToDefault = () => {
    if (disabled || defaultValue === undefined) {
      return;
    }

    if (createGesture) {
      const handle = createGesture();
      if (handle?.preview(defaultValue)) handle.commit();
    } else { begin?.(); preview?.(defaultValue); commit?.(); }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (disabled) {
      return;
    }

    if (event.key === 'Escape' && dragRef.current?.handle) {
      event.preventDefault(); event.stopPropagation();
      const handle = dragRef.current.handle;
      dragRef.current.retire?.();
      dragRef.current = null; setScrubbing(false); handle.cancel();
      return;
    }
    const stepAmount = step * scrubMultiplier({ alt: event.altKey, shift: event.shiftKey });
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

    // Alt's tenth-steps would otherwise print as 0.7999999 after a few presses.
    next = Number(next.toFixed(6));
    event.preventDefault();
    if (createGesture) {
      const handle = createGesture();
      if (handle?.preview(clampFinite(next, min, max))) handle.commit();
    } else { begin?.(); preview?.(clampFinite(next, min, max)); commit?.(); }
  };

  const formatted = format(value) + suffix;
  const resetHint = defaultValue === undefined ? '' : ' · double-click to reset to ' + format(defaultValue) + suffix;

  // Under `pointerOnly` the sibling Slider owns the keyboard and the accessible
  // name, so publishing a second slider identity here is what produced two
  // adjacent tab stops announcing the same thing.
  const identity = pointerOnly
    ? ({ 'aria-hidden': true, tabIndex: -1 } as const)
    : ({
        'aria-label': label + ' value',
        'aria-valuemax': max,
        'aria-valuemin': min,
        'aria-valuenow': value,
        'aria-valuetext': formatted,
        role: 'slider',
        tabIndex: disabled ? -1 : 0,
      } as const);

  const readout = (
    <span
      {...identity}
      aria-disabled={disabled || undefined}
      className={clsx(
        'numeric focus-ring select-none rounded px-1 tabular-nums transition-colors duration-150 ease-pro',
        disabled
          ? 'cursor-not-allowed text-muted'
          : 'cursor-ew-resize hover:bg-hover hover:text-primary',
        scrubbing ? 'bg-accent-surface text-primary' : 'text-secondary',
        className,
      )}
      data-scrub-readout={label}
      onDoubleClick={resetToDefault}
      onKeyDown={pointerOnly ? (event) => { if (event.key === 'Escape') handleKeyDown(event); } : handleKeyDown}
      onPointerCancel={endDrag}
      onLostPointerCapture={createGesture ? endDrag : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
    >
      {display ?? formatted}
    </span>
  );

  if (disabled) {
    return readout;
  }

  return (
    <Tooltip content={'Drag to scrub' + resetHint} open={scrubbing ? false : undefined} side="left">
      {readout}
    </Tooltip>
  );
}
