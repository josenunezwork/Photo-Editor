import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';

import { energyIsLit, type EnergyTints, type EnergyView } from './energy';
import { MOTION_MS, usePresence, motionStill, useMotionStill, watchMotionVisibility } from './motion';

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
    const release = watchMotionVisibility();
    return () => {
      release();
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
    <span className="energy-edge-ring" data-energy-ring="bloom"><span className="energy-edge-light" data-mo-loop /></span>
    <span className="energy-edge-ring" data-energy-ring="core"><span className="energy-edge-light" data-mo-loop /></span>
  </span>;
}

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
  const still = useMotionStill() || motionStill(); // the hook is false on its first render; the sync read keeps a reduced-motion first paint still
  // The lit drawing stays for one swap after work stops, fading out over the drained ring, so the mark never blinks off.
  const { leaving } = usePresence(lit, MOTION_MS.swap);
  const [last, setLast] = useState<EnergyView | null>(lit ? view : null);
  if (lit && (last?.state !== view.state || last.progress !== view.progress)) setLast(view);
  const fading = leaving && last !== null;
  const shown = lit || !fading ? view : last;
  const drawn = lit || fading;
  const known = drawn && shown.progress !== null;
  const moving = drawn && !known && !still;
  const fill = Math.min(1, Math.max(0, shown.progress ?? 0)) * ARC_PATH_LENGTH;
  const stroke = { fill: 'none', strokeWidth: 1.5, strokeLinecap: 'round', pathLength: ARC_PATH_LENGTH, cx: 8, cy: 8, r: MARK_RING } as const;
  const rest = { stroke: 'var(--border-control)' } as const;
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    // SMIL ignores the CSS pause rule: hold the comet and the breath while the tab is hidden.
    const root = svg.current;
    if (!moving || !root?.pauseAnimations) return undefined;
    const sync = () => { if (document.visibilityState === 'hidden') root.pauseAnimations(); else root.unpauseAnimations(); };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => { document.removeEventListener('visibilitychange', sync); };
  }, [moving]);
  return <span aria-hidden="true" data-energy-mark={shown.state} data-energy={drawn ? shown.state : 'drained'} className="energy-mark"
    data-energy-progress={known ? 'known' : undefined} style={known ? { '--energy-arc': String(shown.progress) } as CSSProperties : undefined}>
    <svg ref={svg} viewBox="0 0 16 16" width="14" height="14" focusable="false" data-energy-mark-svg="true">
      {!lit && <>
        <circle {...stroke} data-energy-mark-track={fading ? undefined : 'true'} style={rest} />
        <g transform="translate(8 8)"><g data-energy-mark-spark={fading ? undefined : 'still'}><path d={SPARK} style={{ fill: 'var(--border-control)' }} /></g></g>
      </>}
      {drawn && <g data-energy-mark-lit="true" style={fading ? { opacity: 0, transition: `opacity ${String(MOTION_MS.swap)}ms var(--ease-out)` } : undefined}>
        <circle {...stroke} data-energy-mark-track="true" style={{ stroke: known ? 'var(--border-control)' : 'color-mix(in srgb, var(--ask) 22%, transparent)' }} />
        {known && <circle {...stroke} data-energy-mark-fill="true" transform="rotate(-90 8 8)" strokeDasharray={`${String(fill)} ${String(ARC_PATH_LENGTH)}`}
          style={{ stroke: 'var(--ask)', transition: 'stroke-dasharray 240ms var(--ease-ai-settle)' }} />}
        {moving && <g data-energy-mark-comet="true">
          <circle {...stroke} strokeDasharray="14 86" strokeDashoffset="9" style={{ stroke: 'var(--ask)', opacity: 0.35 }} />
          <circle {...stroke} strokeDasharray="7 93" style={{ stroke: 'var(--ask)' }} />
          <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${String(MOTION_MS.tempo / 2000)}s`} repeatCount="indefinite" />
        </g>}
        <g transform="translate(8 8)">
          <g data-energy-mark-spark={moving ? 'breathing' : 'still'}>
            <path d={SPARK} style={{ fill: 'var(--ask)' }} />
            {moving && <animateTransform attributeName="transform" type="scale" values="1;0.88;1" keyTimes="0;0.5;1" calcMode="spline"
              keySplines="0.2 0 0 1;0.2 0 0 1" dur={`${String(MOTION_MS.tempo / 1000)}s`} repeatCount="indefinite" />}
          </g>
        </g>
      </g>}
    </svg>
  </span>;
}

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
