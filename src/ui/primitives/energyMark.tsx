import { useEffect, useState, type CSSProperties } from 'react';

import { brandArches, brandDoor } from '@/lib/brandDrawing';

import { energyIsLit, type EnergyView } from './energy';
import { useEnergyPresence } from './energyEdge';
import { MOTION_MS, motionStill, useMotionStill, usePresence, watchMotionVisibility } from './motion';

/** The logo at its smallest: nine arches from the upper tip round to the lower one, then the door. */
const PIECES = [...brandArches('small'), brandDoor('small')];

/** `energy.css` lights each piece by its place in the row; `paused` freezes mid-wave opacity while fading out. */
const moon = (loop?: true, paused?: boolean) => PIECES.map((d, at) => (
  <path key={at} d={d} data-mo-loop={loop} style={{ '--moon-at': at, ...(paused ? { animationPlayState: 'paused' } : null) } as CSSProperties} />
));

/**
 * The waiting sign beside a line of words: the logo's small moon. While work runs its arches light up one after another
 * and then the door does, in CSS and by opacity alone, so it goes on while the page computes. With a measured share they
 * fill in that order. Paused or drained it is still, its arches grey and only the door bright; under reduced motion it
 * is still, and the arches' colour tells the state. `ask` as on `EnergyEdge`.
 */
export function EnergyMark({ view, ask = true }: Readonly<{ view: EnergyView; ask?: boolean }>) {
  const lit = energyIsLit(view);
  useEnergyPresence(lit && ask);
  const still = useMotionStill() || motionStill(); // the hook is false on its first render; the sync read keeps a reduced-motion first paint still
  // The lit moon stays for one swap after work stops, fading out over the grey one, so the mark never blinks off.
  const { leaving } = usePresence(lit, MOTION_MS.swap);
  const [last, setLast] = useState<EnergyView | null>(lit ? view : null);
  if (lit && (last?.state !== view.state || last.progress !== view.progress)) setLast(view);
  const fading = leaving && last !== null;
  const shown = lit || !fading ? view : last;
  const drawn = lit || fading;
  const known = drawn && shown.progress !== null;
  const moving = drawn && !known && !still;
  useEffect(() => (moving ? watchMotionVisibility() : undefined), [moving]);
  return <span aria-hidden="true" data-energy-mark={shown.state} data-energy={drawn ? shown.state : 'drained'} className="energy-mark"
    data-energy-progress={known ? 'known' : undefined} style={known ? { '--energy-arc': String(shown.progress) } as CSSProperties : undefined}>
    <svg viewBox="8.5 8.5 83 83" focusable="false">
      {!lit && moon()}
      {drawn && <g data-energy-mark-lit="true" style={fading ? { opacity: 0, transition: 'opacity var(--mo-swap) var(--ease-out)' } : undefined}>{moon(moving || undefined, fading)}</g>}
    </svg>
  </span>;
}
