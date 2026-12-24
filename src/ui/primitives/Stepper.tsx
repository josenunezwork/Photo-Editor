import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import './controlMarks.css';
import { endStepKeyRun, pressStepKey, releaseStepKey } from '@/lib/history/stepKeyRun';

interface StepperProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly label: string;
  readonly disabled?: boolean;
  /** Spoken value with its unit; omitted, the bare number is announced. */
  readonly valueText?: string;
  /** Every new value, live while a press travels over the notches. */
  readonly onChange?: (value: number) => void;
  /** Once at the end of a press, also one that changed nothing, and once per key. */
  readonly onCommit?: (value: number) => void;
  /** Double-click on the notch the value already stands at, e.g. reset to the default. */
  readonly onNotchesDoubleClick?: () => void;
}

/** The most notches that can still be told apart and hit in a panel's width. */
const MOST_NOTCHES = 12;

/** Whether a parameter is a small count (1 to at most 12, whole steps), which reads better in notches than on a track. */
export function fitsStepper({ max, min, step }: { max: number; min: number; step: number }): boolean {
  return step === 1 && Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max > min && max <= MOST_NOTCHES;
}

const END_CLASS = 'mo-press grid h-5 w-5 shrink-0 place-items-center rounded text-secondary hover:bg-control-fill-hover hover:text-primary aria-disabled:pointer-events-none aria-disabled:opacity-dim';

/**
 * A small whole number: one notch per value between a minus and a plus. Press a notch, or press and travel, to choose;
 * the arrows step, Home and End go to the ends. One slider to assistive tech, as the track it stands in for is; the ends
 * are for the pointer and stay out of the tab order. The caller prints the figure.
 */
export function Stepper({ disabled = false, label, max, min, onChange, onCommit, onNotchesDoubleClick, value, valueText }: StepperProps) {
  const notchesRef = useRef<HTMLDivElement>(null);
  /** The pointer that is down, and the value last sent: `value` may lag a fast drag by a render. */
  const press = useRef<{ pointerId: number; sent: number } | null>(null);
  /** Whether the last two presses landed on the value as it stood: only then is a double-click not two choices. */
  const stood = useRef([false, false]);
  const [aim, setAim] = useState<number | null>(null);
  const send = (next: number, from: number): number => {
    const kept = Math.min(max, Math.max(min, next));
    if (kept !== from) onChange?.(kept);
    return kept;
  };
  const valueAt = (clientX: number): number => {
    const box = notchesRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return value;
    return Math.min(max, Math.max(min, min + Math.floor(((clientX - box.left) / box.width) * (max - min + 1))));
  };
  const begin = (event: PointerEvent<HTMLElement>, next: number) => {
    if (disabled || event.button !== 0 || press.current) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    press.current = { pointerId: event.pointerId, sent: send(next, value) };
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    press.current = null;
    onCommit?.(current.sent);
  };
  const stepWithKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.metaKey || event.ctrlKey) return;
    const next = event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'PageUp' ? value + 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === 'PageDown' ? value - 1
        : event.key === 'Home' ? min : event.key === 'End' ? max : null;
    if (next === null) return;
    event.preventDefault();
    const kept = send(next, value);
    onCommit?.(kept);
  };
  const endButton = (by: -1 | 1) => {
    const spent = disabled || (by < 0 ? value <= min : value >= max);
    return (
      <span aria-disabled={spent || undefined} aria-hidden="true" className={END_CLASS} data-stepper-end={by < 0 ? 'less' : 'more'}
        onLostPointerCapture={end} onPointerCancel={end} onPointerDown={(event) => { begin(event, value + by); }} onPointerUp={end}
        // The arrows answer after a press here too, as they do after one on the notches.
        onMouseDown={(event) => { event.preventDefault(); if (!disabled) notchesRef.current?.focus({ preventScroll: true }); }}>
        <svg fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 12 12" width="12"><path d={by < 0 ? 'M2.5 6H9.5' : 'M2.5 6H9.5M6 2.5V9.5'} /></svg>
      </span>
    );
  };
  return (
    <div className="-mx-1.5 flex h-5 min-w-0 items-center gap-1">
      {endButton(-1)}
      <div
        aria-disabled={disabled || undefined}
        aria-label={label}
        aria-orientation="horizontal"
        aria-valuemax={max}
        aria-valuemin={min}
        aria-valuenow={value}
        aria-valuetext={valueText}
        className={'focus-ring focus-visible:!outline-offset-1 flex h-5 min-w-0 flex-1 touch-none items-center rounded ' + (disabled ? 'cursor-not-allowed opacity-dim' : 'cursor-pointer')}
        onDoubleClick={() => { if (!disabled && stood.current.every(Boolean)) onNotchesDoubleClick?.(); }}
        onBlur={(event) => { endStepKeyRun(event.target); }}
        onKeyDown={(event) => { pressStepKey(event.target, event.key); stepWithKey(event); }}
        onKeyUp={(event) => { releaseStepKey(event.target, event.key); }}
        onLostPointerCapture={end}
        onPointerCancel={end}
        onPointerDown={(event) => {
          const at = valueAt(event.clientX);
          stood.current = [stood.current[1]!, at === value];
          begin(event, at);
        }}
        onPointerLeave={() => { setAim(null); }}
        onPointerMove={(event) => {
          if (disabled) return;
          const at = valueAt(event.clientX);
          if (press.current?.pointerId === event.pointerId) press.current.sent = send(at, press.current.sent);
          setAim(at);
        }}
        onPointerUp={end}
        ref={notchesRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
      >
        {Array.from({ length: max - min + 1 }, (_, index) => min + index).map((notch) => (
          <span className="flex min-w-0 flex-1 px-[1.5px]" key={notch}>
            <span className="step-notch" data-aim={aim !== null && notch <= aim && notch > value ? '' : undefined} data-on={notch <= value ? '' : undefined} />
          </span>
        ))}
      </div>
      {endButton(1)}
    </div>
  );
}
