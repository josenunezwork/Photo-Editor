import { useId, type CSSProperties, type ReactElement, type ReactNode } from 'react';

import type { SpotName, SpotSize } from '@/ui/primitives/Spot';

/*
 * The spot illustrations, on one 96 by 72 grid. The grammar is the Ask glyphs' (askGlyphs.tsx) at a larger size: the
 * rounded frame with a hill line is a photo, dashed means not there yet, and the one tinted shape is what changes.
 * Parts overlap by clipping what is behind, never by filling with a surface colour, so a drawing sits on any surface.
 */

const LINE_PX = 1.5;
const TINT = { fill: 'currentColor', fillOpacity: 0.14 } as const;
/** The seen gap between a part in front and the line behind it. */
const GAP = 2.5;
/** `mo-reveal` with its travel reversed: the part comes down into place. Still zero under reduced motion. */
const FALL = { '--mo-rise': 'calc(var(--motion-distance) * -1)' } as CSSProperties;

const round = (value: number): number => Math.round(value * 10) / 10;

/** A rounded rectangle as a path, so it can also be a hole in a clip. */
function box(x: number, y: number, w: number, h: number, r = 4): string {
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;
}
const boxHole = (x: number, y: number, w: number, h: number, r = 4): string => box(x - GAP, y - GAP, w + 2 * GAP, h + 2 * GAP, r + GAP);
const discHole = (cx: number, cy: number, r: number): string => box(cx - r - GAP, cy - r - GAP, 2 * (r + GAP), 2 * (r + GAP), r + GAP);

/** What is behind: `children` with the shape in front (`hole`) cut out. */
function Behind({ hole, children }: { hole: string; children: ReactNode }) {
  const id = `spot${useId().replace(/\W/g, '')}`;
  return (
    <>
      <clipPath id={id}><path clipRule="evenodd" d={`M-20-20h136v112h-136z${hole}`} /></clipPath>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  );
}

/** One moving part; `step` is its place in the short stagger. */
function Part({ step = 0, fall = false, children }: { step?: number; fall?: boolean; children: ReactNode }) {
  return <g className="mo-reveal" style={{ '--mo-i': step, ...(fall ? FALL : null) } as CSSProperties}>{children}</g>;
}

function Photo({ x, y, w = 40, h = 30, tint = false }: { x: number; y: number; w?: number; h?: number; tint?: boolean }) {
  const at = (fx: number, fy: number): string => `${round(x + w * fx)} ${round(y + h * fy)}`;
  return (
    <>
      <path d={box(x, y, w, h)} {...(tint ? TINT : null)} />
      <path d={`M${at(0, 0.8)}L${at(0.3, 0.48)} ${at(0.54, 0.74)} ${at(0.68, 0.6)} ${at(1, 0.88)}`} />
      <circle cx={round(x + w * 0.73)} cy={round(y + h * 0.3)} r={round(h * 0.09)} />
    </>
  );
}

/** A tinted disc with a check that draws once the set has settled. */
function CheckDisc({ cx, cy }: { cx: number; cy: number }) {
  return <Part step={2}><circle cx={cx} cy={cy} r={11} {...TINT} /><Tick d={`M${cx - 5} ${cy + 0.5}l3.5 3.5 6.5-7.5`} /></Part>;
}
function Tick({ d }: { d: string }) {
  return <path className="mo-tick" d={d} pathLength={1} style={{ animationDelay: 'var(--mo-arrive)', animationFillMode: 'backwards' }} />;
}

/** Photos going into a folder; the front panel is what they land behind. */
function Folder({ tick = false }: { tick?: boolean }) {
  const mouth = 'M-20 32h136v60h-136z';
  return (
    <>
      <Behind hole={`${boxHole(34, 8, 34, 21.5)}${mouth}`}><path d="M19 40V20a4 4 0 0 1 4-4h12l5 5h33a4 4 0 0 1 4 4v15" /></Behind>
      <Behind hole={mouth}><Part fall step={1}><Photo h={28} w={34} x={34} y={8} /></Part></Behind>
      <path d={box(14, 34.5, 68, 28, 5)} {...TINT} />
      {tick ? <Tick d="M41.5 49l4.5 4.5 8.5-9.5" /> : null}
    </>
  );
}

const ART: Readonly<Record<SpotName, () => ReactElement>> = {
  photoDrop: () => (
    <>
      <Behind hole={boxHole(28, 8, 40, 30)}><path d="M14 38v16a6 6 0 0 0 6 6h56a6 6 0 0 0 6-6V38M14 38h11M71 38h11" /></Behind>
      <Part fall><Photo tint x={28} y={8} /></Part>
      <path d="M48 44v8m-4-3.5 4 4 4-4" />
    </>
  ),
  photoSet: () => (
    <>
      <Behind hole={boxHole(28, 21, 40, 31)}>
        <Part step={1}><path d={box(28, 23, 40, 30)} transform="rotate(-12 48 88)" /></Part>
        <Part step={2}><path d={box(28, 23, 40, 30)} transform="rotate(12 48 88)" /></Part>
      </Behind>
      <Part><Photo h={31} tint x={28} y={21} /></Part>
    </>
  ),
  projectFolder: () => <Folder />,
  searchMiss: () => (
    <>
      <Behind hole={discHole(60, 40, 13)}><path d={box(14, 12, 46, 36)} strokeDasharray="4 5" /></Behind>
      <Part><circle cx={60} cy={40} r={13} {...TINT} /><path d="m69.5 49.5 11 11" /></Part>
    </>
  ),
  recents: () => (
    <>
      <Behind hole={discHole(66, 48, 13)}><Photo h={38} w={50} x={14} y={12} /></Behind>
      <Part><circle cx={66} cy={48} r={13} {...TINT} /><path d="M66 40.5V48l5 3" /></Part>
    </>
  ),
  historySteps: () => (
    <>
      <path d="M22 23.5v7M22 41.5v7" />
      <circle cx={22} cy={18} r={4} strokeDasharray="2.6 3.7" />
      <path d="M35 18h29" strokeDasharray="4 5" />
      <Part step={1}><circle cx={22} cy={36} r={4} {...TINT} /><path d={box(33, 29, 46, 14)} {...TINT} /><path d="M40 36h22" /></Part>
      <Part><circle cx={22} cy={54} r={4} /><path d="M35 54h35" /></Part>
    </>
  ),
  requests: () => (
    <>
      <Behind hole={boxHole(46, 34, 38, 28)}><path d="M18 10h40a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6H31l-9 8v-8h-4a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6zM22 20h32M22 29h20" /></Behind>
      <Part step={1}><Photo h={28} tint w={38} x={46} y={34} /></Part>
    </>
  ),
  layers: () => (
    <>
      <path d="m18 48 30 15 30-15" />
      <path d="m18 37 30 15 30-15" />
      <Part fall><path d="M48 9.5 78 25 48 40.5 18 25z" {...TINT} /></Part>
    </>
  ),
  adjust: () => (
    <>
      <Photo h={38} w={56} x={20} y={8} />
      <Part>
        <path d="M54 8h18a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H54z" {...TINT} />
        <circle cx={54} cy={59} r={4.5} {...TINT} />
      </Part>
      <path d="M20 59h26.5M61.5 59H76" />
    </>
  ),
  looks: () => (
    <>
      <Photo h={27} tint w={32} x={4} y={25} />
      <path d="M40.5 38.5h7.5m-3.5-4 4 4-4 4" />
      <Behind hole={boxHole(53, 25, 32, 27)}><Part step={2}><path d={box(60, 17, 32, 27)} /></Part></Behind>
      <Part step={1}><Photo h={27} tint w={32} x={53} y={25} /></Part>
    </>
  ),
  selection: () => (
    <>
      <circle cx={42} cy={33} r={11} {...TINT} />
      <Behind hole="M59 39l28 12-9 4 8 9-7 6-8-9-6 8z"><path d={box(18, 10, 48, 46)} strokeDasharray="4 5" /></Behind>
      <Part><path d="m62 44 17 7-7 3 6 7-3 2.5-6-7-4 6z" /></Part>
    </>
  ),
  guides: () => (
    <>
      <path d={box(18, 12, 60, 46)} />
      <path d="M40 4v62M10 44h76" strokeDasharray="4 5" />
      <Part><path d={box(40, 23, 26, 21, 2)} {...TINT} /></Part>
    </>
  ),
  setDone: () => (
    <>
      <Behind hole={discHole(66, 50, 11)}>
        <path d="M26 12.5a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4v24" />
        <Part><Photo h={34} w={48} x={16} y={18} /></Part>
      </Behind>
      <CheckDisc cx={66} cy={50} />
    </>
  ),
  exported: () => <Folder tick />,
  archive: () => (
    <>
      <path d="M21 29v28a4 4 0 0 0 4 4h46a4 4 0 0 0 4-4V29M40 40h16" />
      <Part fall><path d={box(15, 13, 66, 13.5, 3)} {...TINT} /></Part>
    </>
  ),
  deleted: () => (
    <>
      <path d="m31 23 2.5 34a4 4 0 0 0 4 4h21a4 4 0 0 0 4-4L65 23" />
      <Part fall><path d="M25 18.5h46M40 18v-4a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v4" /></Part>
      <path d="M41.5 36.5h9a6 6 0 0 1 0 12H45M45.5 32l-4.5 4.5 4.5 4.5" />
    </>
  ),
};

export default function SpotArt({ name, size }: { name: SpotName; size: SpotSize }) {
  const Art = ART[name];
  return (
    <svg fill="none" focusable="false" height={size * 0.75} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth={round((LINE_PX * 96) / size)} viewBox="0 0 96 72" width={size}>
      <Art />
    </svg>
  );
}
