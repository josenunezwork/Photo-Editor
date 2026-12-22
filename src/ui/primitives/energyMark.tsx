import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { askSparkPath } from './askSpark';
import { energyIsLit, type EnergyView } from './energy';
import { useEnergyPresence } from './energyEdge';
import { MOTION_MS, motionStill, useMotionStill, usePresence } from './motion';

/** One four-point spark on a 16-unit grid, centred on the origin. */
const SPARK = askSparkPath(0, 0, 3.4);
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
          style={{ stroke: 'var(--ask)', transition: 'stroke-dasharray var(--motion-base) var(--ease-ai-settle)' }} />}
        {moving && <g data-energy-mark-comet="true">
          <circle {...stroke} strokeDasharray="14 86" strokeDashoffset="9" style={{ stroke: 'var(--ask)', opacity: 0.35 }} />
          <circle {...stroke} strokeDasharray="7 93" style={{ stroke: 'var(--ask)' }} />
          <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur={`${String(MOTION_MS.tempo / 1000)}s`} repeatCount="indefinite" />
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
