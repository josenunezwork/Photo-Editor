// The thing under a click, told by the outline of the photo's one product: for a click where nearness and color tell
// nothing. The outlines are those Select Subject knows. Here nobody looks at them before they count, so each must first
// stand out from the ground.

import { outlinePaleOnPaper } from './paleOnPaper';
import { findSubjectAcrossSurfaces, pieces, squareMost, toGrid } from './subjectAcrossSurfaces';
import { findSubjectByHue } from './subjectByHue';
import { findSubjectByOutline, type SubjectByOutline } from './subjectByOutline';
import { evenOut } from './subjectEdge';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
interface Ground { readonly w: number; readonly h: number; step(from: number, to: number): number }
type Outline = Pick<SubjectByOutline, 'width' | 'height' | 'seed'>;

/** Longest side of the grid the outlines are measured on, and the rim of it that is left out, in cells. */
const GRID = 320, RIM = 3;
/** How far inside and outside the outline a step is taken, and how near to the outline nothing counts as ground, in cells. */
const INSIDE = 3, OUTSIDE = 4, BESIDE = 6;
/** Nearly all of the outline must step this many times as much as nearly all of the ground does, and at least so many levels. */
const CLEARER = 3, LEAST_STEP = 2, OUTLINE_MOST = 0.2, GROUND_MOST = 0.9;
/** A desk, a wall or a road runs on to this many sides of the photo, touching at least this share of each. */
const SIDES = 3, TOUCHES = 0.03;

const at = (values: number[], share: number): number => values.sort((a, b) => a - b)[Math.floor(values.length * share)] ?? 0;

function groundOf(photo: Photo): Ground {
  const { h, rgb, w } = toGrid(photo, GRID), planes = [0, 1, 2].map(c => evenOut(Float32Array.from({ length: w * h }, (_, i) => rgb[i * 3 + c]!), w, h, 1));
  return { w, h, step: (from, to) => Math.hypot(...planes.map(plane => plane[from]! - plane[to]!)) };
}

/** An outline on the grid, 1 inside it. */
const onGrid = ({ height, seed, width }: Outline, w: number, h: number): Uint8Array =>
  Uint8Array.from({ length: w * h }, (_, i) => Number(seed[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 128));

/** Whether a region runs on to most sides of the photo, as a desk or a wall does and a thing does not. */
export function runsOn(found: Outline): boolean {
  const { height: h, seed, width: w } = found, side = (length: number, cell: (i: number) => number): boolean => {
    let on = 0;
    for (let i = 0; i < length; i += 1) on += Number(seed[cell(i)]! >= 128);
    return on >= length * TOUCHES;
  };
  return [side(w, i => RIM * w + i), side(w, i => (h - 1 - RIM) * w + i), side(h, i => i * w + RIM), side(h, i => i * w + w - 1 - RIM)].filter(Boolean).length >= SIDES;
}

/** Whether the outline steps much more than the ground outside it does over the same way. */
function standsOut(on: Uint8Array, { h, step, w }: Ground): boolean {
  const beside = squareMost(on, w, h, BESIDE, 1), way = INSIDE + OUTSIDE, room = way, outline: number[] = [], ground: number[] = [];
  for (let y = room; y < h - room; y += 1) for (let x = room; x < w - room; x += 1) {
    const i = y * w + x;
    if (!beside[i]) { ground.push(Math.max(step(i - INSIDE, i + OUTSIDE), step(i - INSIDE * w, i + OUTSIDE * w))); continue; }
    if (!on[i] || (on[i - 1] && on[i + 1] && on[i - w] && on[i + w])) continue;
    let dx = 0, dy = 0;
    for (let v = -INSIDE; v <= INSIDE; v += 1) for (let u = -INSIDE; u <= INSIDE; u += 1) if (on[i + v * w + u]) { dx -= u; dy -= v; }
    const long = Math.hypot(dx, dy);
    if (long < 1) continue;
    const place = (by: number): number => Math.round(y + dy / long * by) * w + Math.round(x + dx / long * by);
    outline.push(step(place(-INSIDE), place(OUTSIDE)));
  }
  return at(outline, OUTLINE_MOST) >= Math.max(LEAST_STEP, at(ground, GROUND_MOST) * CLEARER);
}

/** The outlines of the photo's one product that stand out from the ground. Not the one across a table and a wall: that takes the shadow along. */
export function* outlinesOnGround(photo: Photo): Generator<SubjectByOutline> {
  let ground: Ground | null = null;
  const looks: readonly (() => Outline & { readonly onEdge?: number } | null)[] = [
    () => outlinePaleOnPaper(photo, null, photo.width, photo.height), () => findSubjectByHue(photo), () => findSubjectByOutline(photo),
  ];
  for (const look of looks) {
    const told = look();
    if (!told || runsOn(told)) continue;
    ground ??= groundOf(photo);
    if (standsOut(onGrid(told, ground.w, ground.h), ground)) yield { width: told.width, height: told.height, seed: told.seed, onEdge: told.onEdge ?? 1 };
  }
}

const cellAt = ({ height, width }: Outline, x: number, y: number): number => Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width));

/** Whether a place lies in an opening of the outline, such as that of a handle: the ground is seen through it. */
function isInOpening(found: Outline, x: number, y: number): boolean {
  const { height: h, seed, width: w } = found, cell = cellAt(found, x, y);
  if (seed[cell]! >= 128) return false;
  const gap = pieces(seed.map(v => Number(v < 128)), w, h).find(piece => piece.includes(cell)) ?? [];
  return !gap.some(i => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1);
}

/** The outlined thing that holds a click at `x`, `y` (0 to 1), without the others beside it; null where none does. */
export function thingByOutline(photo: Photo, x: number, y: number): SubjectByOutline | null {
  for (const found of outlinesOnGround(photo)) {
    const { height: h, seed, width: w } = found, click = cellAt(found, x, y);
    if (seed[click]! < 128) continue;
    const across = findSubjectAcrossSurfaces(photo);
    if (across && isInOpening(across, x, y)) return null;
    const one = new Uint8Array(w * h);
    for (const cell of pieces(seed.map(v => Number(v >= 128)), w, h).find(piece => piece.includes(click)) ?? []) one[cell] = 255;
    return { ...found, seed: one };
  }
  return null;
}
