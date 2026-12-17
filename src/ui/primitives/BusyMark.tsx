import type { CSSProperties } from 'react';

import { energyView, type EnergyView } from './energy';
import { EnergyMark } from './energyEdge';

const BUSY_VIEW = energyView('working');
/** Batch work is not Ask's: the mark takes the accent, never the Ask hue, and reads at 14 px or scaled to `size`. */
const ACCENT_HUE = { '--ask': 'var(--accent)' } as CSSProperties;
/** On a filled action button the accent would vanish into the fill, so the mark is white there. */
const FILL_HUE = { '--ask': '#fff', '--border-control': 'rgba(255,255,255,0.35)' } as CSSProperties;

/** The neutral waiting mark for jobs and export: a still ring with an orbiting comet, or a filling ring when `progress` is known. */
export function BusyMark({ size = 14, progress = null, onFill = false }: Readonly<{ size?: number; progress?: number | null; onFill?: boolean }>) {
  const hue = onFill ? FILL_HUE : ACCENT_HUE;
  const view: EnergyView = progress === null ? BUSY_VIEW : energyView('working', progress);
  return <span aria-hidden="true" data-busy-mark={progress === null ? 'unknown' : 'known'} className="inline-flex shrink-0 items-center justify-center"
    style={size === 14 ? hue : { ...hue, width: size, height: size }}>
    <span className="inline-flex" style={size === 14 ? undefined : { transform: `scale(${String(size / 14)})` }}><EnergyMark view={view} ask={false} /></span>
  </span>;
}
