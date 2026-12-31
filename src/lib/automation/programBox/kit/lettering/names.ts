/** Names of the parts of one thing, under front 4: each stands on the side nearest to its part, so that no line runs across the thing to the other side. */
import { type Box, type Picture, type Rgb } from '@/lib/automation/programBox/kit/pictures';

import { deskOf, done, lead, setBlock, smallInk, type Desk, type Free, type Letters } from './lettering';
import { clamp, wider } from './paint';
import { marginOf, meet } from './place';
import { breaksOf, type Align, type Block } from './type';

/** The thing by its own outline: the corner beside a handle is free. */
export interface Solid { readonly box: Box; readonly at: (x: number, y: number) => boolean }
interface Named { readonly x: number; readonly y: number; readonly say: string }
/** Beside it in the columns left and right; above or below it, over the part itself or with one end there. */
type Side = 'left' | 'right' | `${'above' | 'below'} ${'middle' | 'left' | 'right'}`;
const SIDES: readonly Side[] = ['left', 'right', 'above middle', 'above left', 'above right', 'below middle', 'below left', 'below right'];
type Corner = readonly [number, number];
interface Laid { readonly block: Block; readonly box: Box; readonly corners: readonly Corner[] }

const LARGEST = 0.042, SMALLEST = 0.022, SMALLER = 0.93, GAP = 0.95, /** What letters of half the size cost, in lengths of the picture. */ SHRUNK = 0.15, /** Names in a column look calmer than one above. */ OUT_OF_COLUMN = 0.07, ACROSS = 3, WRONG = 10;

/** Points on a line of corners, a few pixels apart. */
function along(corners: readonly Corner[], step: number): Corner[] {
  return corners.slice(1).flatMap(([x, y], n) => { const [fromX, fromY] = corners[n]!, many = Math.max(1, Math.ceil(Math.hypot(x - fromX, y - fromY) / step)); return Array.from({ length: many }, (_, k): Corner => [fromX + (x - fromX) * k / many, fromY + (y - fromY) * k / many]); });
}
/** The highest and the lowest place of the thing between two columns, each column read once; null where it is not. */
function edgesOf({ at, box }: Solid): (from: number, to: number, isTop: boolean) => number | null {
  const wide = Math.max(0, box.right - box.left), tops = new Float64Array(wide).fill(Infinity), bottoms = new Float64Array(wide).fill(-Infinity);
  for (let x = 0; x < wide; x += 1) {
    for (let y = box.top; y < box.bottom; y += 1) if (at(x + box.left, y)) { tops[x] = y; break; }
    if (tops[x]! < Infinity) for (let y = box.bottom - 1; y >= box.top; y -= 1) if (at(x + box.left, y)) { bottoms[x] = y; break; }
  }
  return (from, to, isTop) => { const some = (isTop ? tops : bottoms).subarray(Math.max(0, Math.floor(from) - box.left), Math.max(0, Math.ceil(to) - box.left)), edge = some.reduce((one, other) => (isTop ? Math.min(one, other) : Math.max(one, other)), isTop ? Infinity : -Infinity); return Number.isFinite(edge) ? edge : null; };
}
/** Names above that lie nearly as high stand on one foot line, and so do those below with their first: off by a hair looks like a mistake. */
function inRows(laid: readonly (Laid | null)[], sides: readonly Side[], unit: number): readonly (Laid | null)[] {
  const footOf = ({ block, box }: Laid, isTop: boolean): number => box.top + (isTop ? block.pieces.at(-1)! : block.pieces[0]!).base * unit;
  return laid.map((one, n) => {
    const isTop = sides[n]!.startsWith('above');
    if (!one || (!isTop && !sides[n]!.startsWith('below'))) return one;
    const own = footOf(one, isTop), others = laid.flatMap((other, k) => (other && sides[k]!.slice(0, 5) === sides[n]!.slice(0, 5) ? [footOf(other, isTop)] : [])).filter((other) => Math.abs(other - own) < unit * 1.5), by = (isTop ? Math.min(...others) : Math.max(...others)) - own;
    return by ? { ...one, box: { ...one.box, top: one.box.top + by, bottom: one.box.bottom + by }, corners: [[one.corners[0]![0], one.corners[0]![1] + by], ...one.corners.slice(1)] } : one;
  });
}

/** Null where not all names find a place: then the columns beside it (lettering.ts) say why. */
export function namesNear(letters: Letters, photo: Picture, points: readonly Named[], solid: Solid, how: Omit<Free, 'at'>, own: Rgb | undefined, called: string): Picture | null {
  const desk: Desk = deskOf(letters, photo, how, called), { calm, out, size, type } = desk, margin = marginOf(out), { box: thing } = solid, edgeOf = edgesOf(solid);
  const inWay = desk.keep.filter((one) => (['left', 'top', 'right', 'bottom'] as const).some((side) => Math.abs(one[side] - thing[side]) > 2)), room = { left: thing.left - margin * 1.6, right: out.width - thing.right - margin * 1.6 };
  const blocks = new Map<string, Block>(), blockOf = (lines: readonly string[], align: Align): Block => { const key = `${align} ${lines.join('\n')}`, known = blocks.get(key) ?? { ...type.block(lines.map((text) => ({ cells: [{ text, size: 1, weight: 600 }] })), align), align }; blocks.set(key, known); return known; };
  const inside = (box: Box): boolean => box.left >= margin * 0.6 && box.top >= margin * 0.6 && box.right <= out.width - margin * 0.6 && box.bottom <= out.height - margin * 0.6;

  const aboveOrBelow = ({ say, x, y }: Named, side: Side, unit: number): Laid | null => {
    const isTop = side.startsWith('above'), all = breaksOf(say, 2), block = blockOf(all.find((lines) => blockOf(lines, 'left').width * unit <= out.width * 0.4) ?? all.at(-1)!, 'left'), w = block.width * unit, h = block.height * unit;
    const left = clamp(side.endsWith('middle') ? x - w / 2 : side.endsWith('left') ? x - w + unit * 0.5 : x - unit * 0.5, margin, Math.max(margin, out.width - margin - w)), edge = edgeOf(left - unit * 0.4, left + w + unit * 0.4, isTop) ?? y, top = isTop ? Math.min(edge, y) - unit * 1.1 - h : Math.max(edge, y) + unit * 1.3;
    const box = { left, top, right: left + w, bottom: top + h }, from = clamp(x, left + unit * 0.3, left + w - unit * 0.3);
    return inside(box) ? { block, box, corners: [[from, isTop ? box.bottom + unit * 0.4 : top - unit * 0.4], [x, y]] } : null;
  };
  /** The names of one side as a column beside the thing, in the order of their parts. */
  const column = (side: 'left' | 'right', some: readonly Named[], unit: number): Map<Named, Laid> | null => {
    const sorted = [...some].sort((one, other) => one.y - other.y), found = sorted.map(({ say }) => breaksOf(say).map((lines) => blockOf(lines, side)).find(({ width }) => width * unit <= room[side]));
    if (found.some((one) => !one)) return null;
    const all = found as Block[], tall = all.reduce((sum, { height }) => sum + (height + GAP) * unit, -GAP * unit);
    if (tall > out.height - margin * 2) return null;
    const tops = sorted.map(({ y }, n) => clamp(y - all[n]!.height * unit / 2, margin, out.height - margin - all[n]!.height * unit));
    for (let n = 1; n < all.length; n += 1) tops[n] = Math.max(tops[n]!, tops[n - 1]! + (all[n - 1]!.height + GAP) * unit);
    for (let n = all.length - 1, floor = out.height - margin; n >= 0; n -= 1) { tops[n] = Math.min(tops[n]!, floor - all[n]!.height * unit); floor = tops[n]! - GAP * unit; }
    const wide = Math.max(0, ...all.map(({ width }) => width)) * unit, off = Math.min(room[side] - wide, margin * 1.2), from = side === 'left' ? thing.left - margin * 0.6 - off - wide : thing.right + margin * 0.6 + off;
    return new Map(sorted.map((point, n) => {
      const block = all[n]!, left = side === 'left' ? from : from + wide - block.width * unit, box = { left, top: tops[n]!, right: left + block.width * unit, bottom: tops[n]! + block.height * unit }, y = (box.top + box.bottom) / 2, x = side === 'left' ? box.right + unit * 0.5 : box.left - unit * 0.5, off = Math.abs(point.y - y);
      const knee = off < unit * 0.12 ? point.x : side === 'left' ? Math.max(x + unit * 0.5, Math.min(point.x - off * 0.6, thing.left - margin * 0.2)) : Math.min(x - unit * 0.5, Math.max(point.x + off * 0.6, thing.right + margin * 0.2));
      return [point, { block, box, corners: [[x, y], [knee, y], [point.x, point.y]] }] as const;
    }));
  };
  const laidBy = (sides: readonly Side[], unit: number): { readonly laid: readonly (Laid | null)[]; readonly cost: number } => {
    const columns = { left: column('left', points.filter((_, n) => sides[n] === 'left'), unit), right: column('right', points.filter((_, n) => sides[n] === 'right'), unit) };
    const laid = inRows(points.map((point, n) => { const side = sides[n]!; return side === 'left' || side === 'right' ? columns[side]?.get(point) ?? null : aboveOrBelow(point, side, unit); }), sides, unit), step = Math.max(3, size * 0.006), ways = laid.map((one) => (one ? along(one.corners, step) : []));
    let cost = 0;
    for (const [n, one] of laid.entries()) {
      if (!one) { cost += WRONG; continue; }
      const wide = wider(one.box, unit * 0.3), way = ways[n]!, isIn = ([x, y]: Corner, box: Box): boolean => x > box.left && x < box.right && y > box.top && y < box.bottom, others = laid.flatMap((other, k) => (other && k !== n ? [other.box] : []));
      cost += (way.length + way.filter(([x, y]) => solid.at(Math.round(x), Math.round(y))).length * ACROSS) * step / size + (sides[n] === 'left' || sides[n] === 'right' ? 0 : OUT_OF_COLUMN) + calm.at(wide).rough;
      if ([...others, ...inWay].some((other) => meet(wide, other)) || along([[wide.left, one.box.top], [wide.right, one.box.top], [wide.left, (one.box.top + one.box.bottom) / 2], [wide.right, (one.box.top + one.box.bottom) / 2], [wide.left, one.box.bottom], [wide.right, one.box.bottom]], step).some(([x, y]) => solid.at(Math.round(x), Math.round(y)))) cost += WRONG;
      if (way.some((at) => [...others, ...inWay].some((other) => isIn(at, wider(other, unit * 0.2))))) cost += 1;
      // Two lines that cross or run into each other cannot be told apart.
      if (ways.some((other, k) => k > n && other.some(([x, y]) => way.some(([ownX, ownY]) => Math.hypot(x - ownX, y - ownY) < step)))) cost += 1;
    }
    return { laid, cost: cost / points.length };
  };

  let best: { readonly laid: readonly Laid[]; readonly unit: number } | null = null, least = Infinity;
  for (let unit = size * LARGEST; unit >= size * SMALLEST; unit *= SMALLER) {
    const shrunk = (1 - unit / (size * LARGEST)) * 2 * SHRUNK;
    if (shrunk >= least) break;
    let sides = points.map((point): Side => (point.x < (thing.left + thing.right) / 2 ? 'left' : 'right')), now = laidBy(sides, unit);
    for (let round = 0, isBetter = true; isBetter && round < 4; round += 1) {
      isBetter = false;
      for (let n = 0; n < points.length; n += 1) for (const side of SIDES) { if (side === sides[n]) continue; const other = sides.map((one, k) => (k === n ? side : one)), next = laidBy(other, unit); if (next.cost < now.cost - 1e-6) { sides = other; now = next; isBetter = true; } }
    }
    if (now.cost * points.length >= WRONG || now.cost + shrunk >= least) continue;
    least = now.cost + shrunk; best = { laid: now.laid as readonly Laid[], unit };
  }
  if (!best) return null;
  const { laid, unit } = best, { ink, words } = smallInk(desk, laid.map(({ box }) => box), [], unit, own);
  for (const { block, box, corners } of laid) { lead(desk, corners, unit, ink); setBlock(desk, { block, unit }, box.left, box.top, words); }
  return done(desk, laid.map(({ box }) => box));
}
