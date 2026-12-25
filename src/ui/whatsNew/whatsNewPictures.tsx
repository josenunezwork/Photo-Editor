import type { CSSProperties, ReactElement, ReactNode } from 'react';

import './whatsNewPictures.css';

/*
 * One small drawing for each thing, on a 176 by 104 grid, in the hand of the spot illustrations (spotArt.tsx): a rounded
 * frame with a hill line is a photo, and dashed means not there. Two inks: the line, and the blue the app draws its own
 * marks on a photo with, for the one thing the feature does. The markup is the last moment; the motion only leads to it.
 */

const MARK = { stroke: 'var(--canvas-ink)' } as const;
const MARK_FILL = { fill: 'var(--canvas-ink)', stroke: 'none' } as const;
const MARK_TINT = { fill: 'var(--canvas-ink)', fillOpacity: 0.18, stroke: 'var(--canvas-ink)' } as const;
const TINT = { fill: 'currentColor', fillOpacity: 0.12 } as const;
const PAPER = { fill: 'var(--whats-new-ground)' } as const;

type Move = 'from' | 'show' | 'gone' | 'draw' | 'grow';

/** One moving part. `at` and `lasts` count beats; `dx` and `dy` are where it comes from. */
function Part({ at = 0, children, dx = 0, dy = 0, lasts = 1, move = 'from' }: { at?: number; children: ReactNode; dx?: number; dy?: number; lasts?: number; move?: Move }) {
  return <g className={`wn-${move}`} style={{ '--at': at, '--for': lasts, '--dx': `${dx.toString()}px`, '--dy': `${dy.toString()}px` } as CSSProperties}>{children}</g>;
}

/** A line that is drawn from its start to its end. */
function Drawn({ at = 0, d, lasts = 1, width }: { at?: number; d: string; lasts?: number; width?: number }) {
  return <path className="wn-draw" d={d} pathLength={1} strokeWidth={width} style={{ '--at': at, '--for': lasts } as CSSProperties} {...MARK} />;
}

function Photo({ h, hasSun = true, w, x, y, ...ink }: { x: number; y: number; w: number; h: number; hasSun?: boolean; fill?: string; fillOpacity?: number; stroke?: string }) {
  const at = (fx: number, fy: number) => `${(x + w * fx).toFixed(1)} ${(y + h * fy).toFixed(1)}`;
  return (
    <>
      <rect height={h} rx={Math.min(5, h / 6)} width={w} x={x} y={y} {...PAPER} />
      <rect height={h} rx={Math.min(5, h / 6)} width={w} x={x} y={y} {...ink} />
      <path d={`M${at(0, 0.8)}L${at(0.3, 0.5)} ${at(0.52, 0.72)} ${at(0.68, 0.58)} ${at(1, 0.86)}`} stroke={ink.stroke} />
      {hasSun ? <circle cx={x + w * 0.74} cy={y + h * 0.28} r={h * 0.08} stroke={ink.stroke} /> : null}
    </>
  );
}

const Pointer = ({ x, y }: { x: number; y: number }) => <path d="M0 0v13l3.4-3 2.3 5 2.6-1.2-2.3-4.8 4.6-.4z" {...PAPER} transform={`translate(${x.toString()} ${y.toString()})`} />;

export const HealPicture = () => (
  <>
    <Photo h={72} w={108} x={34} y={16} />
    <circle cx={74} cy={38} r={3.5} strokeDasharray="1.8 2.6" />
    <Part at={1.1} lasts={0.6} move="gone"><circle cx={74} cy={38} r={4.5} {...PAPER} /><circle cx={74} cy={38} r={4} {...MARK_FILL} /></Part>
    <Part dx={46} dy={34}><circle cx={74} cy={38} r={11} {...MARK} /></Part>
    <Part at={1.1} lasts={0.6} move="grow"><path d="M74 20.5v3M91.5 38h-3M74 55.5v-3M56.5 38h3" {...MARK} /></Part>
  </>
);

const SPECKS = [[56, 32], [83, 27], [70, 50], [102, 57], [124, 72], [52, 74]] as const;
export const SpecksPicture = () => (
  <>
    <rect height={76} rx={5} width={116} x={30} y={14} />
    <path d="M94 77l9-6" />
    {SPECKS.map(([x, y]) => <circle cx={x} cy={y} fill="currentColor" key={x} r={1.6} stroke="none" />)}
    {SPECKS.map(([x, y], index) => <Part at={0.3 + index * 0.22} key={x} lasts={0.6} move="grow"><circle cx={x} cy={y} r={6.5} {...MARK} /></Part>)}
    <Part at={1.7} lasts={0.6} move="grow"><rect height={14} rx={7} transform="rotate(-33 98.5 74)" width={22} x={87.5} y={67} {...MARK} /></Part>
  </>
);

export const MendPicture = () => (
  <>
    <path d="M24 26h.01M24 52h.01M24 78h.01M42 13h.01M42 91h.01M138 13h.01M138 91h.01M154 26h.01M154 78h.01M154 52h.01M90 9h.01M90 95h.01" strokeWidth={2.4} />
    <path d="M58 24h48v48a10 10 0 0 1-10 10H68a10 10 0 0 1-10-10z" {...TINT} />
    <path d="M58 36h48" />
    <path d="M106 40h8a14 14 0 0 1 0 28h-8" strokeDasharray="2.5 4" />
    <Drawn at={0.3} d="M106 40h8a14 14 0 0 1 0 28h-8" lasts={1.6} width={5} />
    <Part at={0.3} dy={-28} lasts={1.6}><circle cx={106} cy={68} r={7} {...MARK} /></Part>
  </>
);

export const BadgePicture = () => (
  <>
    <Photo h={72} hasSun={false} w={96} x={30} y={18} />
    <Part at={0.2} lasts={0.9} move="grow">
      <path d="M126 9l5.6 4.6 7-1.7 3 6.6 7.2 1.5-.2 7.2 5.6 4.6-3.3 6.4 2.8 6.7-5.8 4.3-.5 7.2-7.1 1.2-3.6 6.3-6.8-2.4-6 4.1-5.2-5-7.2 1-2.3-6.9-6.8-2.6 1.2-7.1-5-5.2 4.3-5.8-2.1-6.9 6.2-3.6 1-7.2 7.2-.4 4-6z" transform="translate(-1 2) scale(.98)" {...PAPER} />
      <path d="M126 9l5.6 4.6 7-1.7 3 6.6 7.2 1.5-.2 7.2 5.6 4.6-3.3 6.4 2.8 6.7-5.8 4.3-.5 7.2-7.1 1.2-3.6 6.3-6.8-2.4-6 4.1-5.2-5-7.2 1-2.3-6.9-6.8-2.6 1.2-7.1-5-5.2 4.3-5.8-2.1-6.9 6.2-3.6 1-7.2 7.2-.4 4-6z" transform="translate(-1 2) scale(.98)" {...MARK_TINT} />
      <path d="M133 28l-14 18" {...MARK} /><circle cx={119} cy={31} r={3.4} {...MARK} /><circle cx={133} cy={43} r={3.4} {...MARK} />
    </Part>
  </>
);

export const TextStylesPicture = () => (
  <>
    <Photo h={76} hasSun={false} w={128} x={24} y={14} />
    <Part at={0.9} lasts={0.8} move="show"><rect height={52} rx={9} width={80} x={48} y={26} {...PAPER} stroke="none" /><rect height={52} rx={9} width={80} x={48} y={26} {...MARK_TINT} stroke="none" /></Part>
    <Drawn at={0.1} d="M57 68L72 34 87 68" lasts={0.9} width={4} />
    <Drawn at={0.5} d="M62.5 56h19" lasts={0.5} width={4} />
    <Drawn at={0.7} d="M117 57.5a10.5 10.5 0 1 0-21 0 10.5 10.5 0 0 0 21 0" lasts={0.7} width={4} />
    <Drawn at={1.1} d="M117 47v21" lasts={0.4} width={4} />
  </>
);

export const ArrowPicture = () => (
  <>
    <rect height={76} rx={5} width={116} x={30} y={14} />
    <circle cx={110} cy={38} r={13} {...TINT} />
    <path d="M110 25c1-4 4-6 8-6" />
    <Drawn at={0.2} d="M50 76L92 48.5" lasts={1.2} width={2.4} />
    <Part at={1.1} lasts={0.6} move="grow"><path d="M97 45l-14.5 2.3 7 10.7z" {...MARK_FILL} /></Part>
  </>
);

export const LayoutPicture = () => (
  <>
    <rect height={84} rx={5} width={112} x={32} y={10} />
    <Part dx={-22} move="from"><Photo h={72} w={48} x={38} y={16} /></Part>
    <Part at={0.3} dx={22}><Photo h={33} w={46} x={92} y={16} /></Part>
    <rect height={33} rx={5} strokeDasharray="2.5 4" width={46} x={92} y={55} />
    <Part at={0.8} dx={26} dy={18}><Photo h={33} w={46} x={92} y={55} {...MARK_TINT} /></Part>
  </>
);

export const TwoUpPicture = () => (
  <>
    <Photo h={62} w={66} x={18} y={21} />
    <Photo h={62} w={66} x={92} y={21} />
    <rect height={22} rx={3} strokeDasharray="2.5 4" width={24} x={32} y={40} />
    <Part at={0.3} dx={-74} lasts={1.4}><rect height={22} rx={3} width={24} x={106} y={40} {...PAPER} /><rect height={22} rx={3} width={24} x={106} y={40} {...MARK_TINT} /><Pointer x={122} y={54} /></Part>
  </>
);

export const SameEditsPicture = () => (
  <>
    {[0, 1, 2].map((index) => (
      <g key={index}>
        <Photo h={36} w={44} x={16 + index * 50} y={18} />
        <Part at={index * 0.6} lasts={index === 0 ? 0.01 : 0.8} move="show"><Photo h={36} w={44} x={16 + index * 50} y={18} {...MARK_TINT} /></Part>
      </g>
    ))}
    <path d="M38 76h100" />
    <Part at={0} dx={-68} lasts={1.6}><circle cx={118} cy={76} r={6} {...PAPER} /><circle cx={118} cy={76} r={6} {...MARK_TINT} /></Part>
  </>
);

export const DragOutPicture = () => (
  <>
    <path d="M112 62V21a5 5 0 0 0-5-5H25a5 5 0 0 0-5 5v52a5 5 0 0 0 5 5h70" />
    <path d="M20 30h92M27 23h.01M33 23h.01M39 23h.01" />
    <rect height={8} rx={1.5} strokeDasharray="1.8 2.2" width={12} x={92} y={19} />
    <Part at={0.2} dx={-34} dy={-44} lasts={1.5}><Photo h={34} w={44} x={106} y={52} {...MARK_TINT} /><Pointer x={134} y={74} /></Part>
  </>
);

const LEAF = 'M0 24C0 9 10 0 30 0c0 18-9 28-24 28M0 34C2 22 8 14 18 9';
export const SharpPicture = () => (
  <>
    <path d={LEAF} transform="translate(22 40) scale(.72)" />
    <path d="M52 52h12m-4-4 4 4-4 4" />
    <Part at={0.2} lasts={1.3} move="grow">
      <path d={LEAF} strokeWidth={0.5} transform="translate(86 16) scale(2.05)" {...MARK} />
      <rect height={76} rx={1} strokeDasharray="2.5 4" width={70} x={82} y={12} />
      {[[82, 12], [152, 12], [82, 88], [152, 88]].map(([x, y]) => <rect height={6} key={`${x!.toString()} ${y!.toString()}`} rx={1} width={6} x={x! - 3} y={y! - 3} {...PAPER} />)}
    </Part>
  </>
);

export const SearchPicture = () => (
  <>
    <rect height={22} rx={6} width={124} x={26} y={12} />
    <circle cx={38} cy={22} r={4} /><path d="M41 25l3 3" />
    <Drawn at={0.1} d="M52 23h15" lasts={0.6} width={2.4} /><Drawn at={0.6} d="M74 23h22" lasts={0.7} width={2.4} />
    <Part at={1.2} dy={-6} lasts={0.7}><Part at={1.2} lasts={0.7} move="show">
      <rect height={18} rx={5} width={124} x={26} y={42} {...MARK_TINT} /><circle cx={38} cy={51} r={4} {...MARK} /><path d="M38 47v8" {...MARK} /><path d="M52 51h46" {...MARK} />
    </Part></Part>
    <Part at={1.45} dy={-6} lasts={0.7}><Part at={1.45} lasts={0.7} move="show"><circle cx={38} cy={71} r={4} /><path d="M52 71h32" /><circle cx={38} cy={88} r={4} /><path d="M52 88h40" /></Part></Part>
  </>
);

export const ShopReadyPicture = () => (
  <>
    <Part at={0.2} lasts={0.9} move="grow"><rect height={84} rx={3} width={84} x={46} y={10} {...PAPER} /><rect height={84} rx={3} width={84} x={46} y={10} {...MARK} /></Part>
    <Part at={1.1} lasts={0.7} move="show"><ellipse cx={88} cy={78} rx={27} ry={4} {...MARK_TINT} stroke="none" /></Part>
    <path d="M70 32h30v36a9 9 0 0 1-9 9H79a9 9 0 0 1-9-9z" {...PAPER} /><path d="M70 32h30v36a9 9 0 0 1-9 9H79a9 9 0 0 1-9-9z" {...TINT} />
    <path d="M100 42h5a9 9 0 0 1 0 18h-5" />
  </>
);

export const LargestFilePicture = () => (
  <>
    <Photo h={52} w={72} x={52} y={12} />
    <path d="M40 82h96" />
    <path d="M108 74v16" strokeDasharray="2.5 3" {...MARK} />
    <Part at={0.2} dx={30} lasts={1.5}><circle cx={98} cy={82} r={6} {...PAPER} /><circle cx={98} cy={82} r={6} {...MARK_TINT} /></Part>
  </>
);

export const KeysPicture = () => (
  <>
    <rect height={62} rx={7} width={128} x={24} y={21} />
    {[0, 1, 2, 3, 4, 5].map((key) => <rect height={14} key={key} rx={3} width={14} x={33 + key * 19} y={30} />)}
    <rect height={14} rx={3} width={52} x={71} y={60} /><rect height={14} rx={3} width={14} x={128} y={60} />
    <Part at={0.3} dy={-5} lasts={0.7}><rect height={14} rx={3} width={33} x={33} y={60} {...PAPER} /><rect height={14} rx={3} width={33} x={33} y={60} {...MARK_TINT} /></Part>
    <Part at={0.9} dy={-5} lasts={0.7}><rect height={14} rx={3} width={14} x={90} y={30} {...PAPER} /><rect height={14} rx={3} width={14} x={90} y={30} {...MARK_TINT} /></Part>
  </>
);

export type WhatsNewPicture = () => ReactElement;
