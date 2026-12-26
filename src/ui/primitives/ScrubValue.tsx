import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { clsx } from 'clsx';

import { clampFinite } from '@/lib/mathUtils';
import { endStepKeyRun, pressStepKey, releaseStepKey } from '@/lib/history/stepKeyRun';
import { givePhotoTheKeyboard, isBesidePhoto } from '@/lib/shell/photoKeyboard';
import { isScrubGesture, scrubMultiplier, scrubValue } from '@/lib/shell/scrub';

import { clampNoticeText } from './clampNotice';
import { DraftNumberInput } from './DraftNumberInput';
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
  /** The grid of an Alt-drag (see `ScrubConfig`). */
  fineStep?: number;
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

/** A second click this soon after the one that opened the field is a double-click: the default comes back, ready to type over. */
const DOUBLE_CLICK_MS = 500;
/** How long the reason for a clamped number stays under the figure. */
const CLAMP_NOTICE_MS = 4000;

function defaultFormat(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * A draggable numeric readout ("scrubby slider"): horizontal drag scrubs the value
 * (Shift = coarse ×10, Alt = fine ×0.1), double-click resets to `defaultValue`, and
 * arrow keys nudge for keyboard users. A plain click turns the figure into a field to type in
 * ("64", "*2", "50%"), unless the host opens its own (`createGesture`) or the grip shows a label (`display`). `begin`/`preview`/`commit` are the host's preview
 * transaction; `begin` fires only once a real scrub starts, so plain clicks and
 * double-clicks never open a stray transaction. stopPropagation on pointer-down lets this
 * live inside a container that also starts a transaction on pointer-down (e.g. a slider box).
 */
export function ScrubValue({
  value,
  min,
  max,
  step,
  fineStep,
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
  const typeable = !createGesture && display === undefined;
  const [typing, setTyping] = useState(false);
  const typingSince = useRef(0);
  const fieldRef = useRef<HTMLInputElement>(null);
  const readoutRef = useRef<HTMLSpanElement>(null);
  // Enter and Escape close the field. Beside the photo the keyboard goes back to it, so the arrows nudge a layer and not
  // the figure. Elsewhere focus rests on the figure, where tool shortcuts work: left on the page body it
  // would be sent on to the slider (`watchLostFocus`), whose tooltip opens on focus. The figure's own stays shut until
  // the pointer leaves.
  const closedByKey = useRef(false);
  const [quiet, setQuiet] = useState(false);
  useLayoutEffect(() => {
    if (typing || !closedByKey.current) return;
    closedByKey.current = false;
    setQuiet(true);
    if (readoutRef.current && isBesidePhoto(readoutRef.current) && givePhotoTheKeyboard()) return;
    readoutRef.current?.focus({ preventScroll: true });
  }, [typing]);
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  useEffect(() => {
    if (clampNotice === null) return undefined;
    const timer = window.setTimeout(() => { setClampNotice(null); }, CLAMP_NOTICE_MS);
    return () => { window.clearTimeout(timer); };
  }, [clampNotice]);
  useEffect(() => () => { dragRef.current?.retire?.(); dragRef.current = null; }, []);

  const handlePointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (disabled || event.button !== 0 || (createGesture && dragRef.current)) {
      return;
    }

    setClampNotice(null);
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

    const next = scrubValue(drag.startValue, deltaX, { fineStep, max, min, step }, { shift: event.shiftKey, alt: event.altKey });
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
    } else if (typeable && event.type === 'pointerup') {
      typingSince.current = event.timeStamp;
      setTyping(true);
    }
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
  // "px" of "64 px": the format owns the unit, so the field asks it for the word to print and to accept.
  const unit = formatted.replace(/^[-\d.,\s]+/, '') || undefined;
  const help = (display === undefined ? 'Drag or type' : 'Drag to change')
    + (defaultValue === undefined ? '' : ', double-click for ' + format(defaultValue) + suffix);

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
        'numeric select-none rounded px-1 tabular-nums transition-colors duration-150 ease-pro',
        pointerOnly ? 'outline-none' : 'focus-ring',
        disabled
          ? 'cursor-not-allowed text-muted'
          : 'cursor-ew-resize hover:bg-hover hover:text-primary',
        scrubbing ? 'bg-accent-surface text-primary' : 'text-secondary',
        className,
      )}
      data-scrub-readout={label}
      ref={readoutRef}
      onBlur={(event) => { endStepKeyRun(event.target); setQuiet(false); }}
      onDoubleClick={resetToDefault}
      onKeyDown={pointerOnly ? (event) => { if (event.key === 'Escape') handleKeyDown(event); } : (event) => { pressStepKey(event.target, event.key); handleKeyDown(event); }}
      onKeyUp={(event) => { releaseStepKey(event.target, event.key); }}
      onPointerCancel={endDrag}
      onLostPointerCapture={createGesture ? endDrag : undefined}
      onPointerDown={handlePointerDown}
      onPointerLeave={() => { setQuiet(false); }}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
    >
      {display ?? formatted}
    </span>
  );

  if (disabled) {
    return readout;
  }

  if (typing) {
    return (
      <span
        className={clsx('relative inline-flex h-6 items-center', className)}
        onDoubleClick={(event) => {
          if (event.timeStamp - typingSince.current > DOUBLE_CLICK_MS) return;
          resetToDefault();
          // Many double-click a number to type over it. Closed here, the field would hand their digits to the layer's opacity.
          queueMicrotask(() => fieldRef.current?.select());
        }}
      >
        {/* Hung out by the field's extra side padding, so the figure does not move when it becomes a field. */}
        <span className="absolute -left-0.5 top-0">
          <DraftNumberInput
            aria-label={label}
            autoFocus
            className="!text-[11px]"
            label=""
            max={max}
            min={min}
            onBlur={() => { setTyping(false); }}
            onClamp={(typed, kept) => { setClampNotice(clampNoticeText(label, typed, kept, unit)); }}
            onCommit={(next) => { begin?.(); preview?.(next); commit?.(); }}
            // Closed by Enter, the field drops focus and the tool shortcuts answer again.
            // Left on the next microtask, once the committed draft is gone, or leaving would commit it again.
            inputRef={fieldRef}
            onKeyDown={(event) => { closedByKey.current = event.key === 'Enter' || event.key === 'Escape'; }}
            onEnterCommit={() => { queueMicrotask(() => fieldRef.current?.blur()); }}
            step={step}
            unit={unit}
            value={Number(value.toFixed(3))}
            variant="inline"
          />
        </span>
      </span>
    );
  }

  // The reason for a clamped number takes the tooltip's place: the options row clips anything drawn inside it.
  return (
    <>
      <Tooltip content={clampNotice ?? help} open={clampNotice !== null ? true : scrubbing || quiet ? false : undefined} side="bottom">{readout}</Tooltip>
      {clampNotice === null ? null : <span className="sr-only" role="status">{clampNotice}</span>}
    </>
  );
}
