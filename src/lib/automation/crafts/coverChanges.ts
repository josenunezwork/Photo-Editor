/** Which close-ups of a finished picture to look at, so that no changed place is missed: each separate one gets a window before any gets a second, and what is too large for one is followed along its rim. */
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Half of a pair in askLook/pairs.ts: a window no larger is shown one to one. In smaller scale scattered specks vanished. */
const SEEN = 480;
/** Changes closer than about 30 pixels are one, as with the old atlas, which spread each by 15. Also the width of the rim (it was 12 to each side). */
const CELL = 16;
/** From the old atlas: fewer pixels are noise; so much of a place inside of a view, and it is seen there. */
const LEAST = 12, INSIDE = 0.8, MARGIN = 16;
/** From the old rim sweep: enough of the rim, and so many windows more at most. */
const RIM_COVERED = 0.9, RIM_MORE = 4;
/** Chosen, not measured: in a view that is made smaller a place must still be so many pixels long; and past so many places it is noise, and joining them would take long. */
const STILL = 12, MOST_SPOTS = 64;

export interface CoverHow {
  readonly most: number;
  /** A change up to this long is shown whole, a longer one along its rim: `closeEdge` of askLook/signs.ts. */
  readonly whole: number;
  /** What is shown close anyway. */
  readonly shown?: readonly Box[];
}
export interface Cover {
  readonly windows: readonly Box[];
  /** Changed places that no window shows. */
  readonly left: readonly Box[];
}
interface Spot { readonly id: number; readonly box: Box; /** Summed difference. */ readonly much: number }
interface Found { readonly across: number; readonly down: number; readonly labels: Int32Array; /** For each cell on the rim of a change how hard it ends there. */ readonly rim: Float64Array; readonly spots: readonly Spot[] }

const long = ({ bottom, left, right, top }: Box): number => Math.max(right - left, bottom - top);
const area = ({ bottom, left, right, top }: Box): number => (right - left) * (bottom - top);
const around = (one: Box, other: Box): Box => ({ left: Math.min(one.left, other.left), top: Math.min(one.top, other.top), right: Math.max(one.right, other.right), bottom: Math.max(one.bottom, other.bottom) });

function isSeen(box: Box, views: readonly Box[]): boolean {
  return views.some((view) => {
    const wide = Math.min(box.right, view.right) - Math.max(box.left, view.left), high = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top), by = SEEN / Math.max(1, long(view));
    return wide > 0 && high > 0 && wide * high >= INSIDE * area(box) && (by >= 1 || long(box) * by >= STILL);
  });
}

/** A square with ground around the place, moved inward at the edge of the picture. A half of SEEN at least: `view` enlarges no more than twice. */
function roomed(box: Box, { height, width }: Size): Box {
  const most = long(box), side = most + MARGIN * 2 > SEEN ? most + MARGIN * 2 : Math.min(SEEN, Math.max(SEEN / 2, Math.round(most * 1.5)));
  const start = (from: number, to: number, size: number): number => Math.max(0, Math.min(size - side, Math.round((from + to - side) / 2)));
  const left = start(box.left, box.right, width), top = start(box.top, box.bottom, height);
  return { left, top, right: Math.min(width, left + side), bottom: Math.min(height, top + side) };
}

function spotsIn(before: Pixels, after: Pixels, changed: Uint8Array): Found {
  const { height, width } = after, across = Math.ceil(width / CELL), down = Math.ceil(height / CELL), sums = new Float64Array(across * down);
  const each = (visit: (x: number, y: number, cell: number) => void): void => {
    for (let y = 0, p = 0; y < height; y += 1) { const row = Math.floor(y / CELL) * across; for (let x = 0; x < width; x += 1, p += 1) if (changed[p]) visit(x, y, row + Math.floor(x / CELL)); }
  };
  each((x, y, cell) => {
    const at = (y * width + x) * 4;
    let by = 1;
    for (let c = 0; c < 4; c += 1) by = Math.max(by, Math.abs(before.data[at + c]! - after.data[at + c]!));
    sums[cell]! += by;
  });
  const { components, labels } = labelComponents(Uint8Array.from(sums, (sum) => Number(sum > 0)), across, down);
  const all = components.map(() => ({ left: width, top: height, right: 0, bottom: 0, count: 0, much: 0, hasRim: false }));
  each((x, y, cell) => {
    const one = all[labels[cell]! - 1]!;
    one.count += 1; one.left = Math.min(one.left, x); one.right = Math.max(one.right, x + 1); one.top = Math.min(one.top, y); one.bottom = Math.max(one.bottom, y + 1);
  });
  const rim = new Float64Array(sums.length);
  sums.forEach((sum, cell) => {
    if (!sum) return;
    const x = cell % across, one = all[labels[cell]! - 1]!;
    one.much += sum;
    if ((x > 0 && !sums[cell - 1]) || (x < across - 1 && !sums[cell + 1]) || (cell >= across && !sums[cell - across]) || (cell + across < sums.length && !sums[cell + across])) { rim[cell] = sum; one.hasRim = true; }
  });
  // All of the picture is another one: then the places that changed most stand for the rim.
  sums.forEach((sum, cell) => { if (sum && !all[labels[cell]! - 1]!.hasRim) rim[cell] = sum; });
  const spots = all.flatMap(({ bottom, count, left, much, right, top }, n): Spot[] => (count < LEAST ? [] : [{ id: n + 1, box: { left, top, right, bottom }, much }]));
  return { across, down, labels, rim, spots };
}

/** While there are too many, the two that lie closest go into one window, as long as it is still shown one to one. */
function joined(spots: readonly Spot[], most: number): Spot[] {
  const all = [...spots];
  while (all.length > most) {
    let first = -1, second = -1, least = Infinity;
    for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) {
      const box = around(all[i]!.box, all[j]!.box);
      if (long(box) + MARGIN * 2 <= SEEN && area(box) < least) { least = area(box); first = i; second = j; }
    }
    if (first < 0) break;
    const one = all[first]!, other = all[second]!;
    all[first] = { id: one.id, box: around(one.box, other.box), much: one.much + other.much };
    all.splice(second, 1);
  }
  return all.sort((a, b) => b.much - a.much);
}

/** The window over most of what is left of the rim, drawn close around it; null when nothing is left. */
function heaviest({ across, down, labels, rim }: Found, isMine: (id: number) => boolean, { height, width }: Size): Box | null {
  const n = Math.floor((SEEN - MARGIN * 2) / CELL), wide = Math.min(n, across), high = Math.min(n, down), row = across + 1, sums = new Float64Array(row * (down + 1));
  const at = (cell: number): number => (rim[cell]! > 0 && isMine(labels[cell]!) ? rim[cell]! : 0);
  for (let y = 0; y < down; y += 1) { let line = 0; for (let x = 0; x < across; x += 1) { line += at(y * across + x); sums[(y + 1) * row + x + 1] = sums[y * row + x + 1]! + line; } }
  let best = 0, left = 0, top = 0;
  for (let y = 0; y <= down - high; y += 1) for (let x = 0; x <= across - wide; x += 1) {
    const sum = sums[(y + high) * row + x + wide]! - sums[y * row + x + wide]! - sums[(y + high) * row + x]! + sums[y * row + x]!;
    if (sum > best) { best = sum; left = x; top = y; }
  }
  if (best <= 0) return null;
  let l = across, t = down, r = 0, b = 0;
  for (let y = top; y < top + high; y += 1) for (let x = left; x < left + wide; x += 1) if (at(y * across + x)) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
  return { left: l * CELL, top: t * CELL, right: Math.min(width, r * CELL), bottom: Math.min(height, b * CELL) };
}

/** `changed`: 1 where a pixel is another one, as `changedIn` of askLook/signs.ts tells it. Both pictures have one size. */
export function coverChanges(before: Pixels, after: Pixels, changed: Uint8Array, { most, shown = [], whole }: CoverHow): Cover {
  const { height, width } = after;
  if (before.width !== width || before.height !== height || changed.length !== width * height) throw new RangeError('coverChanges needs two pictures of one size, and a mask of that size.');
  const found = spotsIn(before, after, changed), { across, down, labels, rim } = found;
  const open = found.spots.filter(({ box }) => !isSeen(box, shown)).sort((a, b) => b.much - a.much), left = open.slice(MOST_SPOTS).map(({ box }) => box), windows: Box[] = [], large = new Set<number>();
  const rimLeft = (ids: ReadonlySet<number>): number => rim.reduce((sum, one, cell) => (one > 0 && ids.has(labels[cell]!) ? sum + one : sum), 0);
  const take = (box: Box): void => {
    const view = roomed(box, after);
    windows.push(view);
    for (let y = Math.ceil(view.top / CELL); y < down && Math.min(height, (y + 1) * CELL) <= view.bottom; y += 1) for (let x = Math.ceil(view.left / CELL); x < across && Math.min(width, (x + 1) * CELL) <= view.right; x += 1) rim[y * across + x] = 0;
  };
  const isLarge = ({ box }: Spot): boolean => long(box) + MARGIN * 2 > Math.max(SEEN, whole);
  const spots = joined(open.slice(0, MOST_SPOTS), most), all = rimLeft(new Set(spots.filter(isLarge).map(({ id }) => id)));
  for (const spot of spots) {
    if (isSeen(spot.box, windows)) continue;
    if (windows.length >= most) { left.push(spot.box); continue; }
    if (!isLarge(spot)) { take(spot.box); continue; }
    large.add(spot.id);
    const part = heaviest(found, (id) => id === spot.id, after);
    if (part) take(part);
  }
  for (let more = 0; more < RIM_MORE && windows.length < most && large.size > 0 && rimLeft(large) > all * (1 - RIM_COVERED); more += 1) {
    const part = heaviest(found, (id) => large.has(id), after);
    if (!part) break;
    take(part);
  }
  return { windows, left };
}
