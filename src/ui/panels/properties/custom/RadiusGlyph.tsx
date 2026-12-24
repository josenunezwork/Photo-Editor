import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { isScrubGesture } from '@/lib/shell/scrub';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { EffectNumberInput, EffectParameterLabel, formatNumber, resetEffectParameter } from '@/ui/panels/properties/ParameterSliderControls';
import { mapEffectGesture, type EffectGesture, type EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

export type RadiusGlyphVariant = 'blur' | 'radius' | 'size';

export interface RadiusGlyphProps {
  createGesture: EffectGestureFactory<number>;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  /** Soft dot (blur), ring (radius) or solid dot (size). */
  variant?: RadiusGlyphVariant;
  suffix?: string;
  /** Shows, speaks and takes a 0..1 value as 0..100%. */
  percent?: boolean;
  /** Typed entry in the readout; a drag or key press goes through `createGesture` instead. */
  onSet: (value: number) => void;
  /** Told of every live value of a drag or key press, after the gesture accepted it. */
  onChange?: (value: number) => void;
}

const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);
/** Pointer travel from the press distance that sweeps the whole range. */
const REACH_PX = 48;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** The sweep's curve: even, or square when the default sits in the lowest fifth, so the low end of a wide range is steerable. */
const sweepPower = (min: number, max: number, defaultValue: number | undefined) =>
  (defaultValue !== undefined && max > min && (defaultValue - min) / (max - min) < 0.2 ? 2 : 1);
const tidy = (value: number) => { const next = Number(value.toFixed(6)); return next === 0 ? 0 : next; };

/**
 * The blur dot spreads across the whole range: a compact, crisp dot at the bottom, a wide feathered haze at the top.
 * Size alone barely moved a soft-edged dot at mid values (blur 30 of 300 looked like blur 0), so the hard core shrinks
 * as the value rises and the dot grows from a third of the box instead of a fifth.
 */
export function blurDotShape(t: number): { scale: number; core: number } {
  // A value that is not a number reads as the minimum rather than poisoning the gradient stops with NaN.
  const clamped = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return { scale: 0.35 + 0.65 * clamped, core: 0.8 * (1 - Math.sqrt(clamped)) };
}

function Glyph({ variant, scale, t, dragging, still }: { variant: RadiusGlyphVariant; scale: number; t: number; dragging: boolean; still: boolean }) {
  const gradientId = 'radius-glyph-soft-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const dot = blurDotShape(t);
  // Growth is a transform only: the SVG strokes are non-scaling, so a bigger ring never gets a fatter line.
  const grow = { transform: 'scale(' + (variant === 'blur' ? dot.scale : scale).toFixed(3) + ')', transformOrigin: '12px 12px' };
  const ease = still ? undefined : 'transform var(--motion-base) var(--ease-out)';
  const halo = still ? undefined : 'opacity var(--motion-base) var(--ease-out)';
  const stroke = { vectorEffect: 'non-scaling-stroke' as const, strokeWidth: 1 };
  return <svg aria-hidden="true" className="h-full w-full overflow-visible" fill="none" viewBox="0 0 24 24">
    <defs>
      <radialGradient id={gradientId} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.95" />
        <stop offset={dot.core.toFixed(3)} stopColor="var(--accent)" stopOpacity="0.95" />
        <stop offset={(dot.core + (1 - dot.core) * 0.5).toFixed(3)} stopColor="var(--accent)" stopOpacity="0.4" />
        <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="12" cy="12" data-glyph-halo="" opacity={dragging ? 1 : 0} r="11.5" stroke="var(--accent)" strokeDasharray="1 3" style={{ transition: halo }} {...stroke} />
    {variant === 'blur' ? <circle cx="12" cy="12" data-glyph-body="" fill={'url(#' + gradientId + ')'} r="11" style={{ ...grow, transition: ease }} /> : null}
    {variant === 'radius' ? <>
      <circle cx="12" cy="12" data-glyph-body="" r="10" stroke="var(--accent)" style={{ ...grow, transition: ease }} {...stroke} />
      <circle cx="12" cy="12" fill="var(--text-muted)" r="1" />
    </> : null}
    {variant === 'size' ? <circle cx="12" cy="12" data-glyph-body="" fill="var(--accent)" r="10" style={{ ...grow, transition: ease }} /> : null}
  </svg>;
}

/** The glyph alone, beside a slider row's name: a picture of the value, never a control. */
export function RadiusMark({ max, min, value, variant }: { max: number; min: number; value: number; variant: RadiusGlyphVariant }) {
  const still = usePrefersReducedMotion();
  // The square root spreads the low end, where most radii live, over the picture's size.
  const t = max > min ? Math.sqrt(clamp((value - min) / (max - min), 0, 1)) : 0;
  return <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" data-radius-mark={variant}>
    <Glyph dragging={false} scale={0.18 + 0.82 * t} still={still} t={t} variant={variant} />
  </span>;
}

/**
 * A live glyph for a radius, blur or size slider: it grows with the value, and pressing it and dragging toward or away
 * from the middle scrubs the value. The drag is relative to where the press began, so a click never jumps the value.
 */
export function RadiusGlyph({ createGesture, label, value, min, max, step, defaultValue, variant = 'radius', suffix, percent = false, onSet, onChange }: RadiusGlyphProps) {
  const still = usePrefersReducedMotion();
  const [dragging, setDragging] = useState(false);
  const [clampNotice, setClampNotice] = useState(null as string | null);
  const drag = useRef(null as { pointerId: number; startDist: number; startValue: number; handle: EffectGesture<number> | null; retire?: () => void } | null);
  const keys = useRef({ held: new Set<string>(), handle: null as EffectGesture<number> | null, last: value });
  const range = max - min;
  const t = range > 0 ? clamp((value - min) / range, 0, 1) : 0;
  const trimmed = percent ? '%' : suffix?.trim();
  const shownScale = percent ? 100 : 1;
  const shown = (stored: number) => tidy(stored * shownScale);

  useEffect(() => () => {
    const current = drag.current;
    drag.current = null;
    current?.retire?.();
    current?.handle?.cancel();
    const handle = keys.current.handle;
    keys.current.handle = null;
    handle?.cancel();
  }, []);

  const quantise = (raw: number, snap: number) => tidy(clamp(min + Math.round((raw - min) / snap) * snap, min, max));

  const settle = (event: PointerEvent<HTMLDivElement> | null, pointerId: number, cancel: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== pointerId) return;
    drag.current = null;
    current.retire?.();
    setDragging(false);
    if (event?.currentTarget.hasPointerCapture?.(pointerId)) event.currentTarget.releasePointerCapture?.(pointerId);
    if (current.handle) { if (cancel) current.handle.cancel(); else current.handle.commit(); }
  };

  const distance = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.hypot(event.clientX - (box.left + box.width / 2), event.clientY - (box.top + box.height / 2));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const delta = distance(event) - current.startDist;
    if (!current.handle) {
      if (!isScrubGesture(delta, 0)) return;
      current.handle = createGesture();
      if (!current.handle) { settle(event, event.pointerId, true); return; }
      const keydown = (key: globalThis.KeyboardEvent) => {
        if (key.key !== 'Escape' || drag.current !== current || key.isComposing) return;
        key.preventDefault(); key.stopImmediatePropagation();
        drag.current = null; current.retire?.(); setDragging(false);
        current.handle?.cancel();
      };
      window.addEventListener('keydown', keydown, true);
      current.retire = () => window.removeEventListener('keydown', keydown, true);
      setDragging(true);
    }
    event.preventDefault();
    // Shift snaps to tenths of the range, Alt slows the sweep tenfold.
    const power = sweepPower(min, max, defaultValue);
    const startReach = range > 0 ? clamp((current.startValue - min) / range, 0, 1) ** (1 / power) : 0;
    const reach = clamp(startReach + (delta / REACH_PX) * (event.altKey && !event.shiftKey ? 0.1 : 1), 0, 1);
    const raw = min + range * reach ** power;
    const next = quantise(raw, event.shiftKey ? Math.max(step, range / 10) : step);
    if (!current.handle.preview(next)) { current.retire?.(); drag.current = null; setDragging(false); return; }
    onChange?.(next);
  };

  const finishKeys = (cancel = false) => {
    const state = keys.current;
    const handle = state.handle;
    state.handle = null; state.held.clear();
    if (handle) { if (cancel) handle.cancel(); else handle.commit(); }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape') {
      if (keys.current.handle) { event.preventDefault(); event.stopPropagation(); finishKeys(true); }
      return;
    }
    if (!STEP_KEYS.has(event.key)) return;
    event.preventDefault();
    const state = keys.current;
    const base = state.handle ? state.last : value;
    const unit = step * (event.altKey ? 0.1 : event.shiftKey ? 10 : 1);
    const next = event.key === 'Home' ? min : event.key === 'End' ? max
      : event.key === 'PageUp' ? base + step * 10 : event.key === 'PageDown' ? base - step * 10
        : event.key === 'ArrowUp' || event.key === 'ArrowRight' ? base + unit : base - unit;
    const target = tidy(clamp(next, min, max));
    if (!state.handle) {
      if (target === value) return;
      state.handle = createGesture();
      if (!state.handle) return;
    }
    state.held.add(event.key);
    state.last = target;
    if (!state.handle.preview(target)) { state.handle = null; state.held.clear(); return; }
    onChange?.(target);
  };

  const readout = formatNumber(shown(value), shown(step)) + (percent ? '%' : trimmed ? ' ' + trimmed : '');
  const typedGesture = percent ? mapEffectGesture(createGesture, (next: number) => tidy(next / shownScale)) : createGesture;
  const defaultNumber = defaultValue;

  return <div className="space-y-1" data-radius-glyph={variant}>
    <div className="flex items-center gap-2">
      <div aria-label={label} aria-valuemax={max} aria-valuemin={min} aria-valuenow={value} aria-valuetext={readout}
        className={'focus-ring relative grid h-8 w-8 shrink-0 cursor-ns-resize touch-none select-none place-items-center rounded-floating bg-inset p-1 text-accent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11'
          + (still ? '' : ' transition-shadow duration-[var(--mo-hover)] ease-pro hover:shadow-[0_0_0_3px_var(--accent-veil)]')
          + (dragging ? ' shadow-[0_0_0_3px_var(--accent-veil)]' : '')}
        data-dragging={dragging ? '' : undefined}
        data-motion={still ? 'still' : 'eased'}
        role="slider" tabIndex={0}
        onBlur={() => finishKeys()}
        onDoubleClick={() => resetEffectParameter(createGesture, defaultNumber, value)}
        onKeyDown={onKeyDown}
        onKeyUp={event => {
          if (!STEP_KEYS.has(event.key)) return;
          keys.current.held.delete(event.key);
          if (keys.current.held.size === 0) finishKeys();
        }}
        onLostPointerCapture={event => settle(event, event.pointerId, false)}
        onPointerCancel={event => settle(event, event.pointerId, true)}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          finishKeys();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          drag.current = { pointerId: event.pointerId, startDist: distance(event), startValue: value, handle: null };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={event => settle(event, event.pointerId, false)}>
        <Glyph dragging={dragging} scale={0.18 + 0.82 * t} still={still} t={t} variant={variant} />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 text-[11px] text-muted">
        <EffectParameterLabel createGesture={createGesture} defaultValue={defaultNumber} label={label}
          scrub={{ min, max, step }} value={value} />
        <span className={'flex min-w-0 items-center ' + (percent ? '' : 'gap-0.5')}>
          <EffectNumberInput createGesture={typedGesture} inline label={label + ' value'} max={shown(max)} min={shown(min)}
            onClamp={(typed, committed) => setClampNotice(clampNoticeText(label, typed, committed, trimmed))}
            onSet={next => { setClampNotice(null); onSet(tidy(next / shownScale)); }} step={shown(step)} value={shown(value)} />
          {trimmed ? <span aria-hidden="true" className="text-muted">{trimmed}</span> : null}
        </span>
      </div>
    </div>
    <ClampNotice text={clampNotice} />
  </div>;
}
