import { useEffect, useRef, type ReactNode } from 'react';

import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';

export type GesturePicture = 'move' | 'transform' | 'marquee' | 'ellipse' | 'lasso' | 'points' | 'wand' | 'quickSelect' | 'crop' | 'paint'
  | 'pencil' | 'erase' | 'fill' | 'gradient' | 'clone' | 'heal' | 'liquify' | 'text' | 'reshape' | 'shape' | 'pick' | 'measure' | 'zoom' | 'pan';

/**
 * One beat: the pointer arrives and presses by `PRESS`, travels its track until `RELEASE`, then the result rests.
 * Marks say how they answer with a class: `g-draw` is drawn along with the travel, `g-grow` opens from the press
 * point, `g-ride` goes with the pointer, `g-land` shows once the press or travel is over. The drawing as written is
 * the finished gesture, which is all that reduced motion shows.
 */
const PRESS = 0.22;
const RELEASE = 0.72;
const DEMO_MS = MOTION_MS.tempo * 0.6;
const SAMPLES = 14;

interface Drawing { readonly track: string; readonly marks: ReactNode }

const INK = 'currentColor';
const DASH = { fill: 'none', stroke: INK, strokeWidth: 1.5, strokeDasharray: '3 2' };
const LINE = { fill: 'none', stroke: INK, strokeWidth: 1.5 };
const SOFT = { fill: INK, fillOpacity: 0.22 };
const BODY = { fill: 'currentColor', fillOpacity: 0.28 };
const STROKE = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const WAVE = 'M12 20C18 8 24 8 29 16S40 23 46 12';
const LOOP = 'M20 9C28 3 42 6 43 14S30 26 20 23S12 14 20 9';
const BLOB = 'M17 11C22 5 37 6 41 12S35 25 26 24S12 17 17 11Z';

const handle = (x: number, y: number, className?: string) => <rect className={className} fill="var(--text-primary)" height="4" key={`${String(x)}-${String(y)}`} width="4" x={x - 2} y={y - 2} />;

const DRAWINGS: Record<GesturePicture, Drawing> = {
  move: { track: 'M22 14L36 18', marks: <rect {...BODY} className="g-ride" height="14" rx="1.5" width="18" x="27" y="10" /> },
  transform: { track: 'M34 19L43 25', marks: <><g className="g-grow" style={{ transformOrigin: '13px 5px' }}><rect {...BODY} height="20" width="30" x="13" y="5" /></g>{handle(13, 5)}{handle(43, 25, 'g-ride')}</> },
  marquee: { track: 'M13 6L43 24', marks: <rect {...DASH} {...SOFT} className="g-grow" height="18" style={{ transformOrigin: '13px 6px' }} width="30" x="13" y="6" /> },
  ellipse: { track: 'M13 6L43 24', marks: <ellipse {...DASH} {...SOFT} className="g-grow" cx="28" cy="15" rx="15" ry="9" style={{ transformOrigin: '13px 6px' }} /> },
  lasso: { track: LOOP, marks: <><path {...SOFT} className="g-land" d={LOOP} /><path {...LINE} className="g-draw" d={LOOP} pathLength="1" /></> },
  points: { track: 'M12 21L22 8L34 18L45 8', marks: <><path {...LINE} className="g-draw" d="M12 21L22 8L34 18L45 8" pathLength="1" />{handle(12, 21)}{handle(22, 8)}{handle(34, 18)}</> },
  wand: { track: 'M28 15L28 15', marks: <><path {...BODY} d={BLOB} /><path {...DASH} {...SOFT} className="g-land" d={BLOB} /></> },
  quickSelect: { track: 'M20 13C26 9 34 11 38 18', marks: <><path {...BODY} d={BLOB} /><path {...DASH} {...SOFT} className="g-land" d={BLOB} /></> },
  crop: { track: 'M49 27L41 22', marks: <><rect {...BODY} height="17" width="31" x="10" y="5" /><path {...STROKE} d="M10 10V5H15M36 5H41V10M15 22H10V17" strokeLinecap="butt" strokeWidth="2" /><path {...STROKE} className="g-ride" d="M41 17V22H36" strokeLinecap="butt" strokeWidth="2" /></> },
  paint: { track: WAVE, marks: <path {...STROKE} className="g-draw" d={WAVE} pathLength="1" strokeWidth="6" /> },
  pencil: { track: WAVE, marks: <path {...STROKE} className="g-draw" d={WAVE} pathLength="1" strokeWidth="1.75" /> },
  erase: { track: WAVE, marks: <><rect {...BODY} height="22" rx="2" width="44" x="6" y="4" /><path {...STROKE} className="g-draw" d={WAVE} pathLength="1" stroke="var(--bg-canvas)" strokeWidth="7" /></> },
  fill: { track: 'M28 15L28 15', marks: <><path {...STROKE} d={BLOB} strokeWidth="1.5" /><path className="g-land" d={BLOB} fill="currentColor" fillOpacity="0.75" /></> },
  gradient: { track: 'M10 15L45 15', marks: <><g className="g-land">{[0, 1, 2, 3, 4, 5, 6].map((step) => <rect fill="currentColor" fillOpacity={0.8 - step * 0.12} height="36" key={step} width="8" x={step * 8} />)}</g><path {...LINE} className="g-draw" d="M10 15L45 15" pathLength="1" />{handle(10, 15)}</> },
  clone: { track: 'M36 17L44 13', marks: <><circle {...BODY} cx="15" cy="15" r="6" /><path {...LINE} d="M15 11.5V18.5M11.5 15H18.5" /><circle className="g-land" cx="41" cy="14.5" fill="currentColor" fillOpacity="0.6" r="6" /></> },
  heal: { track: 'M20 17L36 13', marks: <><g className="g-gone" fill="currentColor"><circle cx="22" cy="16" r="1.5" /><circle cx="28" cy="13.5" r="2" /><circle cx="34" cy="14.5" r="1.25" /></g><path {...STROKE} className="g-draw" d="M20 17L36 13" pathLength="1" strokeOpacity="0.28" strokeWidth="9" /></> },
  liquify: { track: 'M22 15L36 15', marks: <><path {...STROKE} d="M14 5V25M44 5V25" strokeOpacity="0.45" strokeWidth="1.5" /><path {...STROKE} className="g-land" d="M22 5C22 11 35 11 35 15S22 19 22 25" strokeWidth="1.75" /></> },
  text: { track: 'M16 21L16 21', marks: <g className="g-land"><path {...STROKE} d="M16 21L20.5 9L25 21M17.6 17H23.4" strokeWidth="1.75" /><circle {...STROKE} cx="32" cy="17.5" r="3.5" strokeWidth="1.75" /><path {...STROKE} d="M35.5 14V21" strokeWidth="1.75" /><path {...LINE} d="M41 7V23" /></g> },
  reshape: { track: 'M28 17L28 7', marks: <><path {...LINE} className="g-land" d="M10 23Q28 -9 46 23" /><path {...STROKE} d="M10 23Q28 11 46 23" strokeDasharray="2 2" strokeOpacity="0.4" strokeWidth="1.25" />{handle(10, 23)}{handle(46, 23)}{handle(28, 7, 'g-ride')}</> },
  shape: { track: 'M14 6L42 24', marks: <rect className="g-grow" fill="currentColor" fillOpacity="0.75" height="18" rx="2" style={{ transformOrigin: '14px 6px' }} width="28" x="14" y="6" /> },
  pick: { track: 'M20 16L20 16', marks: <><path d={BLOB} fill={INK} fillOpacity="0.55" /><rect className="g-land" fill={INK} height="10" rx="2" stroke="var(--text-primary)" strokeWidth="1.5" width="10" x="42" y="3" /></> },
  measure: {
    track: 'M11 18L45 18',
    marks: <>
      <path {...LINE} className="g-draw" d="M11 18L45 18" pathLength="1" />
      <path {...STROKE} d="M11 12V24" strokeWidth="1.5" />
      <path {...STROKE} className="g-land" d="M45 12V24" strokeWidth="1.5" />
      <rect className="g-land" fill="var(--bg-panel-raised)" height="9" rx="4.5" stroke="currentColor" strokeWidth="1.25" width="16" x="20" y="13.5" />
    </>,
  },
  zoom: { track: 'M27 15L27 15', marks: <g className="g-grow" style={{ transformOrigin: '28px 15px' }}><path {...BODY} d="M4 28L18 9L27 20L33 13L48 28Z" /><circle cx="39" cy="7" fill="currentColor" fillOpacity="0.55" r="3.5" /></g> },
  pan: { track: 'M37 19L23 13', marks: <g className="g-ride"><path {...BODY} d="M2 32L18 9L27 20L33 13L60 38V46H2Z" /><circle cx="42" cy="7" fill="currentColor" fillOpacity="0.55" r="3.5" /></g> },
};

/** Plays the beat twice on `svg` and returns the way to stop it. */
function playGesture(svg: SVGSVGElement): () => void {
  const track = svg.querySelector<SVGPathElement>('.g-track');
  if (!track || motionStill() || typeof svg.animate !== 'function') return () => undefined;
  const length = track.getTotalLength();
  const end = track.getPointAtLength(length);
  const still = length < 1;
  const travelled = Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const point = track.getPointAtLength(length * i / SAMPLES);
    return { offset: PRESS + (RELEASE - PRESS) * i / SAMPLES, at: `translate(${String(point.x - end.x)}px,${String(point.y - end.y)}px)` };
  });
  const start = travelled[0]!.at;
  const running: Animation[] = [];
  const play = (selector: string, frames: Keyframe[]) => {
    for (const el of svg.querySelectorAll(selector)) running.push(el.animate(frames, { duration: DEMO_MS, iterations: 2, delay: MOTION_MS.press, fill: 'backwards' }));
  };
  const travel = (from: string) => [{ offset: 0, transform: from }, ...travelled.map(({ offset, at }) => ({ offset, transform: at })), { offset: 1, transform: 'none' }];
  play('.g-ride', travel(start));
  play('.g-pointer', [
    { offset: 0, opacity: 0, transform: `${start} translate(7px,8px)`, easing: MOTION_EASE.out },
    ...travelled.map(({ offset, at }) => ({ offset, opacity: 1, transform: at })),
    { offset: 1, opacity: 1, transform: 'none' },
  ]);
  play('.g-press', [{ offset: 0, opacity: 0 }, { offset: PRESS, opacity: 0 }, { offset: PRESS + 0.04, opacity: 0.6 }, { offset: still ? PRESS + 0.2 : RELEASE, opacity: 0.6 }, { offset: still ? PRESS + 0.3 : RELEASE + 0.1, opacity: 0 }, { offset: 1, opacity: 0 }]);
  play('.g-draw', [{ offset: 0, strokeDasharray: '1', strokeDashoffset: 1 }, { offset: PRESS, strokeDasharray: '1', strokeDashoffset: 1 }, { offset: RELEASE, strokeDasharray: '1', strokeDashoffset: 0 }, { offset: 1, strokeDasharray: '1', strokeDashoffset: 0 }]);
  play('.g-grow', [{ offset: 0, transform: still ? 'scale(.6)' : 'scale(0)' }, { offset: PRESS, transform: still ? 'scale(.6)' : 'scale(0)', ...(still ? { easing: MOTION_EASE.out } : {}) }, { offset: still ? PRESS + 0.25 : RELEASE, transform: 'none' }, { offset: 1, transform: 'none' }]);
  const landed = still ? PRESS + 0.04 : RELEASE - 0.08;
  play('.g-land', [{ offset: 0, opacity: 0 }, { offset: landed, opacity: 0 }, { offset: landed + 0.14, opacity: 1 }, { offset: 1, opacity: 1 }]);
  play('.g-gone', [{ offset: 0, opacity: 1 }, { offset: PRESS, opacity: 1 }, { offset: RELEASE, opacity: 0 }, { offset: 1, opacity: 0 }]);
  return () => { for (const animation of running) animation.cancel(); };
}

/** A gesture drawn on a small tile. It plays when it arrives and each time `replay` changes, then stands still. */
export function GestureDrawing({ picture, replay }: { readonly picture: GesturePicture; readonly replay: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const { track, marks } = DRAWINGS[picture];
  useEffect(() => (ref.current ? playGesture(ref.current) : undefined), [picture, replay]);
  const [x = 0, y = 0] = (/([\d.]+) ([\d.]+)$/.exec(track) ?? []).slice(1).map(Number);
  return (
    <svg aria-hidden="true" className="h-8 w-[50px] shrink-0 overflow-hidden rounded-inner bg-control-fill text-primary" ref={ref} viewBox="0 0 56 36">
      {marks}
      <path className="g-track" d={track} fill="none" />
      <g className="g-pointer">
        <circle className="g-press" cx={x} cy={y} fill="none" opacity="0" r="5" stroke="var(--text-primary)" strokeWidth="1.25" />
        <path d={`M${String(x)} ${String(y)}v10.5l2.8-2.5 1.9 4 2-.9-1.9-4h3.7Z`} fill="var(--text-primary)" stroke="var(--bg-canvas)" strokeLinejoin="round" strokeWidth="1" />
      </g>
    </svg>
  );
}
