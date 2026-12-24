import { clsx } from 'clsx';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { endStepKeyRun, pressStepKey, releaseStepKey } from '@/lib/history/stepKeyRun';

import { DIAL_SHIFT_DEGREES, dialReading, isFullCircle, shortTurn } from './dialMath';

/** One drag, one held key or one reset: it previews as it goes and is settled once. */
export interface DialGesture { preview: (value: number) => boolean; commit: () => unknown; cancel: () => unknown }

export interface DialProps {
  /** Asked at the first change; null refuses the gesture. */
  createGesture: () => DialGesture | null;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Double-click puts it back; its place on the ring is marked. */
  defaultValue?: number;
  /** Which way 0 points, and which way a growing value turns on screen: the needle points where the effect does. */
  zero?: 'right' | 'up';
  turns?: 'clockwise' | 'counterclockwise';
  /** An amount of turning fills the ring from 0. A direction only points. */
  amount?: boolean;
  /** `row` sits beside a figure, `panel` holds the figure, `stage` holds a picture and also marks every 15 degrees. */
  size?: 'row' | 'panel' | 'stage';
  /** `turn`: the ring goes round by as much as the pointer does, wherever it is taken. `point`: the needle comes to the pointer. */
  grip?: 'point' | 'turn';
  disabled?: boolean;
  /** What stands in the middle. */
  children?: ReactNode;
}

const SIZES = {
  row: { box: 28, ring: 11.5, track: 1.5, className: 'h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11' },
  panel: { box: 96, ring: 35, track: 4, className: 'h-24 w-24 [@media(pointer:coarse)]:h-28 [@media(pointer:coarse)]:w-28' },
  stage: { box: 200, ring: 86, track: 4, className: 'h-[200px] w-[200px]' },
} as const;
/** A press this near the needle takes hold of it where it is, so the value does not jump. */
const HOLD_DEGREES = 14;
/** Nearer the middle than this, a direction means nothing. */
const DEAD_PX = 4;
/** How far to each side the ring lights when the needle catches. */
const CATCH_LIGHT_DEGREES = 24;
const KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/**
 * The one dial for an angle. The value applies at once in every gesture; only a reset or a typed figure lets the needle
 * travel. It catches at right angles and at the default, Alt lets go, Shift steps by 15 degrees, Escape puts a drag back.
 */
export function Dial({ createGesture, label, value, min, max, step = 1, defaultValue, zero = 'right', turns = 'counterclockwise', amount = false, size = 'panel', grip = 'point', disabled = false, children }: DialProps) {
  const { box, ring, track, className } = SIZES[size];
  const surface = useRef<HTMLDivElement>(null);
  const wraps = isFullCircle(min, max);
  const sign = turns === 'clockwise' ? 1 : -1;
  const base = zero === 'up' ? -90 : 0;
  /** Degrees clockwise on screen from the right-hand side. */
  const onScreen = (degrees: number) => base + sign * degrees;

  const [held, setHeld] = useState<'pointer' | 'keys' | null>(null);
  const [from, setFrom] = useState(value);
  const [caught, setCaught] = useState<{ at: number; count: number } | null>(null);
  const gesture = useRef({ handle: null as DialGesture | null, refused: false, pointer: null as number | null, offset: null as number | null, keys: new Set<string>(), last: value, caught: false });
  gesture.current.last = value;

  // The needle takes the short way round the seam instead of spinning back across the whole dial.
  const turned = useRef({ value, shown: value, short: false });
  if (turned.current.value !== value) {
    const change = value - turned.current.value;
    const short = wraps ? shortTurn(turned.current.value, value) : change;
    turned.current = { value, shown: turned.current.shown + short, short: Math.abs(short - change) < 1e-6 };
  }
  const travels = held === null;

  const settle = (cancel = false) => {
    const g = gesture.current;
    const { handle } = g;
    g.handle = null; g.pointer = null; g.keys.clear();
    setHeld(null);
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => () => { const g = gesture.current; const { handle } = g; g.handle = null; g.pointer = null; handle?.cancel(); }, []);
  // In capture on window: an open dialog listens for Escape on document and would close instead.
  useEffect(() => {
    if (held === null) return undefined;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); event.stopImmediatePropagation();
      settleRef.current(true);
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [held]);

  const preview = (next: number) => {
    const g = gesture.current;
    if (next === g.last || g.refused) return;
    g.handle ??= createGesture();
    if (g.handle?.preview(next)) g.last = next;
    else { g.handle = null; g.refused = true; }
  };
  const start = (kind: 'pointer' | 'keys') => {
    gesture.current.refused = false;
    gesture.current.caught = true;
    setFrom(gesture.current.last);
    setHeld(kind);
  };
  const reset = () => {
    const g = gesture.current;
    if (disabled || defaultValue === undefined || g.last === defaultValue) return;
    const handle = createGesture();
    if (handle?.preview(defaultValue)) handle.commit();
  };

  /** The pointer's direction in the dial's own degrees. */
  const directionOf = (event: PointerEvent<HTMLDivElement>): number | null => {
    const rect = surface.current?.getBoundingClientRect();
    if (!rect) return null;
    const dx = event.clientX - rect.left - rect.width / 2;
    const dy = event.clientY - rect.top - rect.height / 2;
    return Math.hypot(dx, dy) < DEAD_PX ? null : sign * ((Math.atan2(dy, dx) * 180) / Math.PI - base);
  };
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const direction = directionOf(event);
    if (direction === null) return;
    g.offset ??= shortTurn(g.last, direction);
    const reading = dialReading(direction - g.offset, { min, max, step, defaultValue }, { shift: event.shiftKey, alt: event.altKey });
    // The seam has two names, 180 and -180: it takes the one on the side the needle came from.
    const next = wraps && reading.value === min && g.last >= (min + max) / 2 ? max : reading.value;
    if (reading.caught && !g.caught) setCaught(was => ({ at: next, count: (was?.count ?? 0) + 1 }));
    g.caught = reading.caught;
    preview(next);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (disabled || event.button !== 0 || g.pointer !== null) return;
    if (g.keys.size > 0) settle();
    // Keeps the press from starting a card drag or a text selection.
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    // A press is not the keyboard: no focus ring, even just after typing.
    event.currentTarget.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    g.pointer = event.pointerId;
    start('pointer');
    const direction = directionOf(event);
    const comes = grip === 'point' && direction !== null && Math.abs(shortTurn(g.last, direction)) > HOLD_DEGREES;
    g.offset = comes ? 0 : direction === null ? null : shortTurn(g.last, direction);
    if (comes) follow(event);
  };
  const onPointerEnd = (cancel: boolean) => (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current.pointer === event.pointerId) settle(cancel);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (event.metaKey || event.ctrlKey) { if (g.keys.size > 0) settle(); return; }
    if (disabled || !KEYS.has(event.key) || event.nativeEvent.isComposing || g.pointer !== null) return;
    event.preventDefault();
    if (g.keys.size === 0) start('keys');
    g.keys.add(event.key);
    const by = event.shiftKey || event.key.startsWith('Page') ? DIAL_SHIFT_DEGREES : event.altKey ? step / 10 : step;
    let next = event.key === 'Home' ? min : event.key === 'End' ? max
      : g.last + (event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'PageUp' ? by : -by);
    if (wraps && next > max) next = min + (next - max);
    else if (wraps && next < min) next = max - (min - next);
    preview(Number(Math.min(max, Math.max(min, next)).toFixed(6)));
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!gesture.current.keys.delete(event.key) || gesture.current.keys.size > 0) return;
    settle();
  };

  const marks: number[] = [];
  const every = size === 'stage' ? 15 : size === 'panel' ? 45 : 90;
  for (let at = 0; at < 360; at += every) if (wraps || (at >= min && at <= max) || (at - 360 >= min && at - 360 <= max)) marks.push(at);
  const small = size === 'row';
  const untouched = defaultValue !== undefined && value === defaultValue;
  const outer = ring + 8;
  const filled = Math.min(360, Math.abs(value));
  const travel = 'transition-transform duration-[var(--mo-move)] ease-pro';

  return (
    <div
      ref={surface}
      aria-disabled={disabled || undefined}
      aria-label={label}
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={value}
      aria-valuetext={`${String(Math.round(value * 100) / 100)} degrees`}
      className={clsx('focus-ring group/dial relative shrink-0 touch-none select-none rounded-full', className,
        disabled ? 'cursor-not-allowed opacity-dim' : held === 'pointer' ? 'cursor-grabbing' : 'cursor-grab')}
      data-dial={size}
      data-held={held ?? undefined}
      onBlur={(event) => { if (gesture.current.keys.size > 0) settle(); endStepKeyRun(event.target); }}
      onDoubleClick={reset}
      onKeyDown={(event) => { pressStepKey(event.target, event.key); onKeyDown(event); }}
      onKeyUp={(event) => { onKeyUp(event); releaseStepKey(event.target, event.key); }}
      onLostPointerCapture={onPointerEnd(false)}
      onPointerCancel={onPointerEnd(true)}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => { if (gesture.current.pointer === event.pointerId) follow(event); }}
      onPointerUp={onPointerEnd(false)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none" strokeLinecap="round" viewBox={[-box / 2, -box / 2, box, box].join(' ')}>
        {wraps ? <circle r={ring} stroke={small ? 'var(--control-edge)' : 'var(--slider-track)'} strokeWidth={track} />
          : <path d={arc(onScreen(min), onScreen(max), ring, sign)} stroke="var(--slider-track)" strokeWidth={track} />}
        {marks.map((at) => {
          const square = at % 90 === 0;
          const quiet = at % 45 !== 0;
          return <path d={small ? `M${String(ring - 3.25)} 0h.01` : `M${String(outer)} 0h${square ? '4' : quiet ? '1' : '2'}`} key={at}
            stroke={square && !small ? 'var(--text-secondary)' : 'var(--text-muted)'} strokeOpacity={square && !small ? 1 : 0.55} strokeWidth={small ? 1.25 : 1.5} transform={`rotate(${String(onScreen(at))})`} />;
        })}
        {defaultValue !== undefined && !untouched && !small ? (
          <circle cx={ring} fill="var(--text-primary)" r="1.25" transform={`rotate(${String(onScreen(defaultValue))})`} />
        ) : null}
        {amount ? (
          <circle
            className={clsx(travels && turned.current.short && 'transition-[stroke-dasharray] duration-[var(--mo-move)] ease-pro')}
            opacity={filled < 0.5 ? 0 : 1} pathLength={360} r={ring} stroke="var(--accent)"
            strokeDasharray={`${String(filled)} 360`} strokeLinecap="butt" strokeWidth={track}
            transform={`rotate(${String(base)}) scale(1 ${String(sign * (value < 0 ? -1 : 1))})`}
          />
        ) : null}
        {/* Where a drag began stays marked until it ends. */}
        <path className="transition-opacity duration-[var(--mo-exit)]" d={small ? `M${String(ring - 4)} 0H${String(ring)}` : `M${String(ring - 7)} 0H${String(ring + 7)}`} opacity={held === 'pointer' && from !== value ? 0.6 : 0}
          stroke="var(--text-secondary)" strokeWidth="1.5" transform={`rotate(${String(onScreen(from))})`} />
        {caught ? (
          <path className="opacity-0" d={arc(-CATCH_LIGHT_DEGREES, CATCH_LIGHT_DEGREES, ring, 1) + (small ? '' : `M${String(outer)} 0h4`)} key={caught.count} stroke="var(--accent-hover)" strokeWidth={track}
            style={{ animation: 'mo-glow var(--mo-glow) var(--ease-out)' }} transform={`rotate(${String(onScreen(caught.at))})`} />
        ) : null}
        <g className={clsx(travels && travel)} data-needle="" style={{ transform: `rotate(${String(onScreen(turned.current.shown))}deg)` }}>
          {small ? <>
            <path d={`M0 0H${String(ring - 1)}`} stroke="var(--accent)" strokeWidth="1.5" />
            <rect className={THUMB_CLASS} fill="var(--accent)" height="4.5" rx="2.25" width="7" x={ring - 3.5} y="-2.25" />
          </> : <>
            {size === 'panel' ? <path d={`M${String(ring - 14)} 0h5`} stroke="var(--text-secondary)" strokeWidth="1.5" /> : null}
            <g className="[filter:drop-shadow(0_1px_1px_var(--shadow-floating))]">
              <rect className={THUMB_CLASS} fill="var(--accent)" height="8" rx="4" width="16" x={ring - 8} y="-4" />
            </g>
            {untouched ? <circle cx={ring} fill="var(--on-accent)" r="1.5" />
              : <path d={`M${String(ring - 4)} 0h8`} stroke="var(--on-accent)" strokeOpacity="0.7" strokeWidth="1" />}
          </>}
        </g>
      </svg>
      {children}
    </div>
  );
}

/** Brighter under the pointer; pressed, it grips: narrower across the ring, on the same frame. */
const THUMB_CLASS = 'transition-[fill,transform] duration-[var(--mo-press)] ease-pro [transform-box:fill-box] [transform-origin:center] group-hover/dial:fill-[var(--accent-hover)] group-data-[held=pointer]/dial:fill-[var(--accent-hover)] group-data-[held=pointer]/dial:[transform:scaleY(0.8)]';

function arc(from: number, to: number, radius: number, sign: number): string {
  const at = (degrees: number) => `${(radius * Math.cos((degrees * Math.PI) / 180)).toFixed(3)} ${(radius * Math.sin((degrees * Math.PI) / 180)).toFixed(3)}`;
  return `M${at(from)}A${String(radius)} ${String(radius)} 0 ${Math.abs(to - from) > 180 ? '1' : '0'} ${sign > 0 ? '1' : '0'} ${at(to)}`;
}
