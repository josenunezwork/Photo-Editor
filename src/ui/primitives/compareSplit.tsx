import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

/**
 * The house compare look, shared by the photo's result divider and every review dialog: one 28 px grip disc with a
 * chevron-bar-chevron glyph, a white divider line with a dark hairline, and two pills at the stage's top corners that
 * fade as the divider comes within reach of them. Ask's compare uses `ask`; project and batch review do not, and then
 * the disc takes the accent instead of Ask's hue.
 */

/** The pills sit at the stage's top corners; a pill fades out over PILL_FADE_PX as the divider comes within reach. */
export const COMPARE_PILL_INSET_PX = 8;
export const COMPARE_PILL_WIDTH_PX = { before: 56, after: 48 } as const;
export const COMPARE_PILL_FADE_PX = 28;
const GROW_MS = 160;
const EASING = 'var(--ease-pro, cubic-bezier(0.2, 0, 0, 1))';

/** The line that rides the divider: white, with a dark hairline so it reads on both bright and dark photos. */
export const COMPARE_LINE_CLASS = 'pointer-events-none w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]';
/** The pill: dark glass with white text, the same on both themes because it sits on a photo. */
export const COMPARE_PILL_CLASS = 'pointer-events-none absolute select-none whitespace-nowrap rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white';

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A pill's opacity for a divider at `x` px in a stage `width` px wide; an unmeasured stage shows both pills. */
export function comparePillOpacity(side: 'before' | 'after', x: number, width: number): number {
  if (!(width > 0)) return 1;
  return side === 'before'
    ? clamp01((x - (COMPARE_PILL_INSET_PX + COMPARE_PILL_WIDTH_PX.before)) / COMPARE_PILL_FADE_PX)
    : clamp01((width - COMPARE_PILL_INSET_PX - COMPARE_PILL_WIDTH_PX.after - x) / COMPARE_PILL_FADE_PX);
}

/** The grip's glyph on a 16-unit grid, 1.5 px strokes: a chevron each way around a centre bar. */
export function CompareGripGlyph({ hook }: Readonly<{ hook?: string }>) {
  return <svg aria-hidden="true" {...(hook ? { [hook]: 'true' } : {})} width="16" height="16" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5.5 5 2.5 8l3 3" />
    <path d="M8 4v8" />
    <path d="M10.5 5 13.5 8l-3 3" />
  </svg>;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
  });
  useEffect(() => {
    const query = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return undefined;
    const update = () => setReduced(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

/**
 * The grip disc. It grows to 1.2x under the pointer and 1.3x while pressed (CSS only, from the nearest `group`
 * ancestor) and does not grow under reduced motion, where hover and press tint the disc instead.
 */
export function CompareGrip({ ask = false, size = 28, hook }: Readonly<{ ask?: boolean; size?: 24 | 28; hook?: string }>) {
  const reduced = usePrefersReducedMotion();
  const tone = ask ? '--ask' : '--accent';
  const tint = ask ? '--ask-muted' : '--accent-veil';
  return <span aria-hidden="true" {...(hook ? { [hook]: 'idle' } : {})} data-compare-grip={ask ? 'ask' : 'plain'}
    className={`pointer-events-none flex items-center justify-center rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.35)] group-hover:bg-[var(--grip-tint)] group-active:bg-[var(--grip-tint)] ${reduced ? '' : 'group-hover:scale-[1.2] group-active:scale-[1.3]'} group-focus-visible:ring-2 group-focus-visible:ring-[var(--grip-tone)] group-focus-visible:ring-offset-1`}
    style={{ width: size, height: size, color: `var(${tone})`, background: 'var(--bg-panel-raised)',
      ['--grip-tone' as string]: `var(${tone})`, ['--grip-tint' as string]: `var(${tint})`,
      transition: reduced ? undefined : `transform ${String(GROW_MS)}ms ${EASING}, background-color ${String(GROW_MS)}ms ${EASING}` }}>
    <CompareGripGlyph />
  </span>;
}

/** The two corner pills for a stage whose divider sits `percent` of the way across. Decoration only. */
export function ComparePills({ percent, before, after, ask = false }: Readonly<{ percent: number; before: ReactNode; after: ReactNode; ask?: boolean }>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const measure = () => setWidth(host.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const x = (clamp01(percent / 100)) * width;
  return <div ref={hostRef} aria-hidden="true" data-compare-pills="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
    <span data-compare-pill="before" className={COMPARE_PILL_CLASS}
      style={{ left: COMPARE_PILL_INSET_PX, top: COMPARE_PILL_INSET_PX, opacity: comparePillOpacity('before', x, width), transition: `opacity ${String(GROW_MS)}ms ${EASING}` }}>{before}</span>
    <span data-compare-pill="after" className={COMPARE_PILL_CLASS}
      style={{ right: COMPARE_PILL_INSET_PX, top: COMPARE_PILL_INSET_PX, opacity: comparePillOpacity('after', x, width), transition: `opacity ${String(GROW_MS)}ms ${EASING}` }}>
      <span className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: ask ? 'var(--ask)' : 'var(--accent)' }} />{after}
    </span>
  </div>;
}

/**
 * The divider drawn on a stage at `percent`: the line, and the grip centred on it. Decoration; the caller wires the
 * pointer to the wrapper it passes through `props` and keeps its own `role="slider"` where it has one.
 */
export function CompareDividerArt({ ask = false }: Readonly<{ ask?: boolean }>) {
  return <>
    <span aria-hidden="true" className={`absolute inset-y-0 left-1/2 -translate-x-1/2 ${COMPARE_LINE_CLASS}`} />
    <span aria-hidden="true" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"><CompareGrip ask={ask} /></span>
  </>;
}

const KEY_STEP = 1;
const KEY_STEP_FAST = 10;

/**
 * The split slider under a compare stage: a track that is the whole stage in miniature, with the grip on it. It is
 * `role="slider"` named by `label` over 0..100 in whole steps; arrows move 1, Shift+arrow and Page keys move 10, Home and
 * End jump to the ends. A press or drag on the track sets the share. `onChange` fires on every move.
 */
export function CompareSplitSlider({ label, value, valueText, onChange, ask = false }: Readonly<{
  label: string; value: number; valueText?: string; onChange: (value: number) => void; ask?: boolean;
}>) {
  const trackRef = useRef<HTMLSpanElement | null>(null);
  const dragging = useRef<number | null>(null);
  const percent = Math.min(100, Math.max(0, Math.round(value)));
  const setFrom = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || !(rect.width > 0)) return;
    onChange(Math.min(100, Math.max(0, Math.round(((clientX - rect.left) / rect.width) * 100))));
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    dragging.current = event.pointerId;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* jsdom has no capture; release still ends the drag. */ }
    event.currentTarget.focus({ preventScroll: true });
    setFrom(event.clientX);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => { if (dragging.current === event.pointerId) setFrom(event.clientX); };
  const end = (event: PointerEvent<HTMLDivElement>) => { if (dragging.current === event.pointerId) dragging.current = null; };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? KEY_STEP_FAST : KEY_STEP;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = percent - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = percent + step;
    else if (event.key === 'PageDown') next = percent - KEY_STEP_FAST;
    else if (event.key === 'PageUp') next = percent + KEY_STEP_FAST;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 100;
    if (next === null) return;
    event.preventDefault();
    onChange(Math.min(100, Math.max(0, next)));
  };
  return <div role="slider" tabIndex={0} aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={percent} aria-valuetext={valueText} data-compare-split-slider="true"
    className="group relative flex h-7 min-w-0 flex-1 cursor-ew-resize touch-none select-none items-center outline-none [@media(pointer:coarse)]:h-11"
    onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onKeyDown={key}>
    <span ref={trackRef} aria-hidden="true" className="relative mx-3.5 block h-1 grow rounded-full bg-control-track">
      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${String(percent)}%`, background: `var(${ask ? '--ask' : '--accent'})`, opacity: 0.55 }} />
      <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${String(percent)}%` }}><CompareGrip ask={ask} size={24} /></span>
    </span>
  </div>;
}

/** A tonal accent row for the track's labels is the caller's own; this is only the shared minimum width of a readout. */
export const COMPARE_READOUT_CLASS = 'min-w-[3rem] shrink-0 text-right text-[11px] font-medium tabular-nums text-primary';

/**
 * A gesture factory for a plain local value (a dialog's draft, not an editor effect): `preview` sets it, `commit` keeps
 * it, `cancel` puts back what it was when the gesture began. Lets the custom property controls drive a dialog's state.
 */
export function localValueGesture(current: () => number, set: (value: number) => void): EffectGestureFactory<number> {
  return () => {
    const start = current();
    return { preview: value => { set(value); return true; }, commit: () => true, cancel: () => { set(start); return true; } };
  };
}
