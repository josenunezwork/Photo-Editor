import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

import { energyIsLit, type EnergyTints, type EnergyView } from './energy';

/** While a request runs, the photo's tone is also published here so chrome outside the canvas can borrow it. */
const PHOTO_TONE = '--energy-photo-a';

/**
 * Publishes (or clears) the photo's leading tone on the document root. One style write per request, no React
 * state: the composer reads it through `src/theme/energy.css`. Returns the undo, for an effect's cleanup.
 */
export function publishEnergyPhotoTone(tone: string | null): () => void {
  if (typeof document === 'undefined' || !tone) return () => {};
  const root = document.documentElement;
  root.style.setProperty(PHOTO_TONE, tone);
  return () => { root.style.removeProperty(PHOTO_TONE); };
}

/**
 * How many lit edges and marks are mounted. Chrome that must know "Ask is working right now" (the top-bar
 * button, the composer) reads this instead of guessing from the DOM; nothing but mounting a lit primitive
 * can raise it, so it cannot say more than what is on screen.
 */
let liveCount = 0;
const liveListeners = new Set<() => void>();
const subscribeLive = (listener: () => void) => { liveListeners.add(listener); return () => { liveListeners.delete(listener); }; };
const isLive = () => liveCount > 0;

function useEnergyPresence(lit: boolean): void {
  useLayoutEffect(() => {
    if (!lit) return undefined;
    liveCount += 1;
    if (liveCount === 1) for (const listener of [...liveListeners]) listener();
    return () => {
      liveCount -= 1;
      if (liveCount === 0) for (const listener of [...liveListeners]) listener();
    };
  }, [lit]);
}

/** True while any lit energy primitive is mounted. */
export function useEnergyLive(): boolean {
  return useSyncExternalStore(subscribeLive, isLive, isLive);
}

/**
 * After Keep: one light travels from `from` to the middle of `to`, and `to` is lit once as it lands.
 * Two fixed overlay elements, positioned once and removed when their single animation ends (or after a
 * timeout where animations do not run). Returns false, and does nothing, without a target on screen.
 */
export function playEnergyDrain(from: Readonly<{ x: number; y: number }>, to: Element | null): boolean {
  if (typeof document === 'undefined' || !to) return false;
  const target = to.getBoundingClientRect();
  if (!(target.width > 0 && target.height > 0)) return false;
  const make = (className: string, style: Record<string, string>) => {
    const element = document.createElement('span');
    element.className = className;
    element.setAttribute('aria-hidden', 'true');
    for (const [name, value] of Object.entries(style)) element.style.setProperty(name, value);
    const remove = () => { element.remove(); };
    element.addEventListener('animationend', remove);
    element.addEventListener('animationcancel', remove);
    window.setTimeout(remove, 4000);
    document.body.append(element);
  };
  const px = (value: number) => `${String(Math.round(value))}px`;
  make('energy-drain', { left: px(from.x), top: px(from.y), '--energy-dx': px(target.left + target.width / 2 - from.x), '--energy-dy': px(target.top + target.height / 2 - from.y) });
  make('energy-landing', { left: px(target.left), top: px(target.top), width: px(target.width), height: px(target.height) });
  return true;
}

/** How long an edge that has stopped stays mounted to fade out: `--energy-settle` in `src/theme/energy.css`. */
export const ENERGY_LEAVE_MS = 240;

/** Everything that decides how one edge looks, kept from its last lit render so the fading copy does not jump. */
interface EdgeLook {
  readonly view: EnergyView;
  readonly tints: EnergyTints | null;
  readonly on: 'photo' | 'area';
  readonly shape: 'frame' | 'round';
  readonly outline: string | null;
  readonly size: 'full' | 'small';
  readonly style: CSSProperties | undefined;
}

const sameRecord = (first: object | null | undefined, second: object | null | undefined) => {
  if (first === second) return true;
  if (!first || !second) return false;
  const firstEntries = Object.entries(first);
  return firstEntries.length === Object.keys(second).length
    && firstEntries.every(([key, value]) => (second as Record<string, unknown>)[key] === value);
};

// Compared by value: callers build new view, tint and style objects on every render.
const sameLook = (first: EdgeLook | null, second: EdgeLook) => first !== null
  && sameRecord(first.view, second.view) && sameRecord(first.tints, second.tints) && sameRecord(first.style, second.style)
  && first.on === second.on && first.shape === second.shape && first.outline === second.outline && first.size === second.size;

/**
 * The look to draw: the current one while lit, and for `ENERGY_LEAVE_MS` after work ends the last lit one, so
 * the light fades instead of vanishing in one frame. Null once that has passed, or if it was never lit.
 * Callers keep the edge mounted and pass a rest view when work ends; unmounting it skips the fade.
 */
function useLeavingLook(look: EdgeLook, lit: boolean): { shown: EdgeLook | null; leaving: boolean } {
  const [last, setLast] = useState<EdgeLook | null>(lit ? look : null);
  if (lit && !sameLook(last, look)) setLast(look);
  const leaving = !lit && last !== null;
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => { setLast(null); }, ENERGY_LEAVE_MS);
    return () => { window.clearTimeout(timer); };
  }, [leaving]);
  return { shown: lit ? look : last, leaving };
}

/** How much of the edge an unknown-progress light covers: longer as the phase advances, never a full turn. */
export function energyArc(view: EnergyView): number {
  return view.progress ?? 0.12 + 0.33 * view.level;
}

/** The inline custom properties one lit edge needs. Photo tones override the theme's; an absent tone leaves it. */
export function energyEdgeStyle(view: EnergyView, tints: EnergyTints | null): CSSProperties {
  const style: Record<string, string> = { '--energy-level': String(view.level), '--energy-arc': String(energyArc(view)) };
  if (tints?.a) style['--energy-a'] = tints.a;
  if (tints?.b) style['--energy-b'] = tints.b;
  if (tints) style['--energy-key'] = tints.key;
  return style as CSSProperties;
}

export interface EnergyEdgeProps {
  readonly view: EnergyView;
  /** Null keeps the theme's tones and its neutral line. */
  readonly tints?: EnergyTints | null;
  /**
   * `photo`: the frame is the whole photo, so the light and its halo fall on the canvas surround.
   * `area`: the frame is inside the photo, so there is no halo to haze the pixels beside it; a two-tone
   * hairline is the frame, and the light carries its own dark casing so it reads on any picture.
   */
  readonly on?: 'photo' | 'area';
  /** `round` cuts the bands as circles (give the edge a full border radius). */
  readonly shape?: 'frame' | 'round';
  /** A `url(...)` image of a marked shape's outline (`energyOutline`): the light follows it instead of the frame. */
  readonly outline?: string | null;
  /** `small`: a thumbnail-sized frame (a photo tile), so the band and halo stay inside the gap around it. */
  readonly size?: 'full' | 'small';
  /**
   * False for work that is not Ask's (a Look run on a tile, a model download): it is lit the same way but
   * does not count toward `useEnergyLive`, so the Ask button is not lit by a batch.
   */
  readonly ask?: boolean;
  readonly className?: string;
  /** Position inside the positioned parent; the edge fills it by default. */
  readonly style?: CSSProperties;
}

/**
 * Light around a frame while Ask works on what is inside it. It is drawn outside the frame, lays no colour
 * on the frame's pixels and takes no pointer input. At rest it draws nothing; when its view goes to rest it
 * draws a fading, no-longer-live copy for `ENERGY_LEAVE_MS`, so nothing animates unless work is running or has
 * just stopped. Keep it mounted and pass a rest view to get the fade. Position it inside a
 * `position: relative|absolute` parent.
 */
export function EnergyEdge({ view, tints = null, on = 'photo', shape = 'frame', outline = null, size = 'full', ask = true, className, style }: EnergyEdgeProps) {
  const lit = energyIsLit(view);
  useEnergyPresence(lit && ask);
  const { shown, leaving } = useLeavingLook({ view, tints, on, shape, outline, size, style }, lit);
  if (!shown) return null;
  const outlined = shown.outline ? { '--energy-outline': shown.outline } as CSSProperties : null;
  return <span aria-hidden="true" data-energy={leaving ? 'leaving' : shown.view.state} data-energy-live={leaving ? undefined : 'true'} data-energy-leaving={leaving ? 'true' : undefined}
    data-energy-progress={shown.view.progress === null ? 'unknown' : 'known'}
    data-energy-tone={shown.tints?.source ?? 'accent'} data-energy-on={shown.on} data-energy-shape={shown.outline ? 'outline' : shown.shape} data-energy-size={shown.size === 'small' ? 'small' : undefined}
    className={className ? `energy-edge ${className}` : 'energy-edge'} style={{ ...shown.style, ...energyEdgeStyle(shown.view, shown.tints), ...outlined }}>
    <span className="energy-edge-halo" />
    <span className="energy-edge-ring" data-energy-ring="bloom"><span className="energy-edge-light" /></span>
    <span className="energy-edge-ring" data-energy-ring="core"><span className="energy-edge-light" /></span>
  </span>;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const subscribeReducedMotion = (listener: () => void) => {
  const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION) : null;
  query?.addEventListener?.('change', listener);
  return () => { query?.removeEventListener?.('change', listener); };
};
const prefersStill = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;

/** One four-point spark on a 16-unit grid, centred on the origin. */
const SPARK = 'M0 -3.4C0.35 -1.1 1.1 -0.35 3.4 0C1.1 0.35 0.35 1.1 0 3.4C-0.35 1.1 -1.1 0.35 -3.4 0C-1.1 -0.35 -0.35 -1.1 0 -3.4Z';
const MARK_RING = 6.25;
const ARC_PATH_LENGTH = 100;

/**
 * The 14px mark beside a line of words: Ask's spark at the centre, breathing, with a short comet orbiting it
 * while work runs. Paused or drained it is a still grey ring around a still grey spark. With a measured fraction
 * the ring fills clockwise around a still spark. Under reduced motion nothing moves and the state shows by shape
 * and colour alone. `ask` as on `EnergyEdge`.
 */
export function EnergyMark({ view, ask = true }: Readonly<{ view: EnergyView; ask?: boolean }>) {
  const lit = energyIsLit(view);
  useEnergyPresence(lit && ask);
  const still = useSyncExternalStore(subscribeReducedMotion, prefersStill, () => false);
  const known = lit && view.progress !== null;
  const moving = lit && !known && !still;
  const hue = lit ? 'var(--ask)' : 'var(--border-control)';
  const fill = Math.min(1, Math.max(0, view.progress ?? 0)) * ARC_PATH_LENGTH;
  const stroke = { fill: 'none', strokeWidth: 1.5, strokeLinecap: 'round', pathLength: ARC_PATH_LENGTH, cx: 8, cy: 8, r: MARK_RING } as const;
  return <span aria-hidden="true" data-energy-mark={view.state} data-energy={lit ? view.state : 'drained'} className="energy-mark"
    data-energy-progress={known ? 'known' : undefined} style={known ? { '--energy-arc': String(view.progress) } as CSSProperties : undefined}>
    <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" data-energy-mark-svg="true">
      <circle {...stroke} data-energy-mark-track="true" style={{ stroke: known ? 'var(--border-control)' : lit ? 'color-mix(in srgb, var(--ask) 22%, transparent)' : 'var(--border-control)' }} />
      {known && <circle {...stroke} data-energy-mark-fill="true" transform="rotate(-90 8 8)" strokeDasharray={`${String(fill)} ${String(ARC_PATH_LENGTH)}`}
        style={{ stroke: 'var(--ask)', transition: 'stroke-dasharray 240ms var(--ease-ai-settle)' }} />}
      {moving && <g data-energy-mark-comet="true">
        <circle {...stroke} strokeDasharray="14 86" strokeDashoffset="9" style={{ stroke: 'var(--ask)', opacity: 0.35 }} />
        <circle {...stroke} strokeDasharray="7 93" style={{ stroke: 'var(--ask)' }} />
        <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="1.2s" repeatCount="indefinite" />
      </g>}
      <g transform="translate(8 8)">
        <g data-energy-mark-spark={moving ? 'breathing' : 'still'}>
          <path d={SPARK} style={{ fill: hue }} />
          {moving && <animateTransform attributeName="transform" type="scale" values="1;0.85;1" keyTimes="0;0.5;1" calcMode="spline"
            keySplines="0.2 0 0 1;0.2 0 0 1" dur="1.6s" repeatCount="indefinite" />}
        </g>
      </g>
    </svg>
  </span>;
}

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
