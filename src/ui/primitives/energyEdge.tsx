import type { CSSProperties } from 'react';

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
  readonly className?: string;
  /**
   * `photo`: the frame is the whole photo, so the light and its halo fall on the canvas surround.
   * `area`: the frame is inside the photo, so there is no halo to haze the pixels beside it; a white
   * hairline and a dark track carry the light instead and keep it visible on any picture.
   */
  readonly on?: 'photo' | 'area';
  /** Position inside the positioned parent; the edge fills it by default. */
  readonly style?: CSSProperties;
}

/**
 * Light around a frame while Ask works on what is inside it. It is drawn outside the frame, covers none of
 * the frame's pixels, takes no pointer input and is not mounted at all at rest or when drained, so nothing
 * animates unless work is running. Position it inside a `position: relative|absolute` parent.
 */
export function EnergyEdge({ view, tints = null, on = 'photo', className, style }: EnergyEdgeProps) {
  if (!energyIsLit(view)) return null;
  return <span aria-hidden="true" data-energy={view.state} data-energy-live="true" data-energy-progress={view.progress === null ? 'unknown' : 'known'}
    data-energy-tone={tints?.source ?? 'accent'} data-energy-on={on} className={className ? `energy-edge ${className}` : 'energy-edge'} style={{ ...style, ...energyEdgeStyle(view, tints) }}>
    <span className="energy-edge-halo" />
    <span className="energy-edge-ring"><span className="energy-edge-light" /></span>
  </span>;
}

/** The 14px mark beside a line of words: travelling while work runs, a still grey ring when paused or drained. */
export function EnergyMark({ view }: Readonly<{ view: EnergyView }>) {
  return <span aria-hidden="true" data-energy-mark={view.state} data-energy={energyIsLit(view) ? view.state : 'drained'} className="energy-mark" />;
}
