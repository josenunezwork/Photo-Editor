import type { CSSProperties, ReactElement, ReactNode } from 'react';

import { brandArches, brandDoor } from '@/lib/brandDrawing';
import { BRAND_MEDIUM } from '@/lib/brandDrawingDetailed';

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

/** One moving part. `at` and `lasts` count beats; `dx`, `dy` and `turn` are where it comes from. */
function Part({ at = 0, children, dx = 0, dy = 0, lasts = 1, move = 'from', turn = 0 }: { at?: number; children: ReactNode; dx?: number; dy?: number; lasts?: number; move?: Move; turn?: number }) {
  return <g className={`wn-${move}`} style={{ '--at': at, '--for': lasts, '--dx': `${dx.toString()}px`, '--dy': `${dy.toString()}px`, '--turn': `${turn.toString()}deg` } as CSSProperties}>{children}</g>;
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

/** The whole logo, so its door is coral and not the blue of a mark: the arches light up in their order, and then the door comes. */
export const NewNamePicture = () => (
  <g stroke="none" transform="translate(38 2)">
    {brandArches(BRAND_MEDIUM).map((path, index) => <Part at={index * 0.04} key={path} lasts={0.6} move="show"><path d={path} fill="currentColor" /></Part>)}
    <Part at={1.6} lasts={0.6} move="grow"><path d={brandDoor(BRAND_MEDIUM)} fill="var(--door)" /></Part>
  </g>
);

export const HealPicture = () => (
  <>
    <Photo h={72} w={108} x={34} y={16} />
    <circle cx={56} cy={38} r={3.5} strokeDasharray="1.8 2.6" />
    <Part at={1.1} lasts={0.6} move="gone"><circle cx={56} cy={38} r={4.5} {...PAPER} /><circle cx={56} cy={38} r={4} {...MARK_FILL} /></Part>
    <Part dx={46} dy={34}><circle cx={56} cy={38} r={11} {...MARK} /></Part>
    <Part at={1.1} lasts={0.6} move="grow"><path d="M56 20.5v3M73.5 38h-3M56 55.5v-3M38.5 38h3" {...MARK} /></Part>
  </>
);

const SPECKS = [[56, 32], [83, 27], [70, 50], [106, 44], [126, 70], [52, 74]] as const;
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

const SEAL = `M${Array.from({ length: 32 }, (_, index) => {
  const reach = index % 2 ? 24.4 : 28, turn = index * Math.PI / 16;
  return `${(123 + reach * Math.cos(turn)).toFixed(1)} ${(39 + reach * Math.sin(turn)).toFixed(1)}`;
}).join('L')}z`;
export const BadgePicture = () => (
  <>
    <Photo h={72} hasSun={false} w={96} x={30} y={18} />
    <Part at={0.2} lasts={0.9} move="grow">
      <path d={SEAL} {...PAPER} /><path d={SEAL} {...MARK_TINT} />
      <path d="M130 30l-14 18" {...MARK} /><circle cx={116} cy={33} r={3.6} {...MARK} /><circle cx={130} cy={45} r={3.6} {...MARK} />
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
    <circle cx={122} cy={37} r={13} {...TINT} />
    <path d="M122 24c1-4 4-6 8-6M42 73h26M42 80h17" />
    <Drawn at={0.2} d="M64 67L98 49.5" lasts={1.2} width={2.4} />
    <Part at={1.1} lasts={0.6} move="grow"><path d="M108 44.3l-13.6.8 4.9 9.7z" {...MARK_FILL} /></Part>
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

/** A word whose middle a person covers; its ends stay whole, so that it can be read. */
export const PutBehindPicture = () => (
  <>
    <Photo h={84} hasSun={false} w={128} x={24} y={10} />
    <Part at={0.2} dx={-12} lasts={1.4}>
      <path d="M57 24.5c-1.5-3-4.5-4.5-8-4.5-5 0-8.5 2.4-8.5 6.2 0 8.6 17 3.2 17 11.9 0 3.7-3.6 5.9-8.7 5.9-4 0-7.2-1.7-8.8-4.8M67 44l10-24 10 24M70.5 36.5h13M97 20v24h14M135 20h-15v24h15M120 32h13" strokeWidth={4.5} {...MARK} />
    </Part>
    <path d="M64 94c0-20 8-28 24-28s24 8 24 28z" {...PAPER} /><path d="M64 94c0-20 8-28 24-28s24 8 24 28z" {...TINT} />
    <circle cx={88} cy={49} r={14} {...PAPER} /><circle cx={88} cy={49} r={14} {...TINT} />
  </>
);

/** One photo, six ways. */
export const AllFiltersPicture = () => (
  <>
    {[0, 1, 2, 3, 4, 5].map((index) => {
      const x = 20 + (index % 3) * 48, y = index < 3 ? 14 : 56;
      return (
        <g key={index}>
          <Photo h={34} w={40} x={x} y={y} />
          <Part at={0.2 + index * 0.2} lasts={0.6} move="show"><rect height={34} rx={5} width={40} x={x} y={y} {...(index === 4 ? MARK_TINT : { fill: 'currentColor', fillOpacity: 0.05 * index })} /></Part>
        </g>
      );
    })}
  </>
);

export const ShopReadyPicture = () => (
  <>
    <rect height={60} rx={5} strokeDasharray="2.5 4" width={140} x={18} y={22} />
    <Part at={0.2} lasts={0.8} move="gone"><rect height={60} rx={5} width={140} x={18} y={22} /></Part>
    <Part at={0.5} lasts={0.9} move="grow"><rect height={84} rx={3} width={84} x={46} y={10} {...MARK} fill="var(--bg-panel-raised)" /></Part>
    <Part at={1.4} lasts={0.6} move="show"><ellipse cx={85} cy={76} rx={31} ry={4.5} {...MARK_TINT} stroke="none" /></Part>
    <Part at={0.2} lasts={1.1} turn={-16}>
      <path d="M99 38h5a10 10 0 0 1 0 20h-5" />
      <path d="M63 27h36v38a10 10 0 0 1-10 10H73a10 10 0 0 1-10-10z" {...PAPER} /><path d="M63 27h36v38a10 10 0 0 1-10 10H73a10 10 0 0 1-10-10z" {...TINT} />
      <path d="M63 36h36" />
    </Part>
  </>
);

/** The size that was typed, and the photo keeps to it. */
export const LargestFilePicture = () => (
  <>
    <Photo h={54} w={76} x={50} y={9} />
    <rect height={22} rx={5} width={76} x={50} y={73} />
    <Drawn at={0.1} d="M58.3 81.4a2.8 2.8 0 1 1 4.9 2l-5.1 5.1h5.8" lasts={0.6} width={1.8} />
    <Drawn at={0.5} d="M69.5 88.5v-9l4.2 5.6 4.2-5.6v9" lasts={0.6} width={1.8} />
    <Drawn at={0.9} d="M83 84h3.3a2.25 2.25 0 0 0 0-4.5H83v9h3.7a2.25 2.25 0 0 0 0-4.5" lasts={0.6} width={1.8} />
    <Part at={1.5} lasts={0.6} move="grow"><circle cx={115} cy={84} r={6} {...MARK_FILL} /><path d="M112.4 84.2l1.9 1.9 3.4-3.8" stroke="var(--whats-new-ground)" strokeWidth={1.5} /></Part>
  </>
);

/** Each row fills the board: seven keys, or four between two of one and a half, or a long one between two keys and one of two. */
const KEYS = [
  ...[0, 1, 2, 3, 4, 5, 6].map((key) => [31 + key * 16.83, 28, 13]),
  [31, 45.5, 21.4], ...[0, 1, 2, 3].map((key) => [56.25 + key * 16.83, 45.5, 13]), [123.6, 45.5, 21.4],
  [31, 63, 29.8], [64.7, 63, 46.6], [115.2, 63, 13], [132, 63, 13],
] as const;
export const KeysPicture = () => (
  <>
    <rect height={62} rx={7} width={128} x={24} y={21} />
    {KEYS.map(([x, y, width]) => <rect height={13} key={`${x} ${y}`} rx={3} width={width} x={x} y={y} />)}
    <Part at={0.3} dy={-5} lasts={0.7}><rect height={13} rx={3} width={29.8} x={31} y={63} {...PAPER} /><rect height={13} rx={3} width={29.8} x={31} y={63} {...MARK_TINT} /><path d="M45.9 65.4l-4.2 4.2h2.2v3.6h4v-3.6h2.2z" {...MARK} /></Part>
    <Part at={0.9} dy={-5} lasts={0.7}><rect height={13} rx={3} width={13} x={89.9} y={45.5} {...PAPER} /><rect height={13} rx={3} width={13} x={89.9} y={45.5} {...MARK_TINT} /><path d="M94.4 52h2.1a1.5 1.5 0 0 0 0-3h-2.1v6h2.4a1.5 1.5 0 0 0 0-3" {...MARK} /></Part>
  </>
);

export type WhatsNewPicture = () => ReactElement;
