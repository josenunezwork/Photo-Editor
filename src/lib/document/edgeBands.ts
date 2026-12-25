/**
 * Bands of color that run from one side of a picture to the other, such as the foot of a poster with the logos on it.
 * In another size they still do, down to the last pixel, and what stands on them is spread over the new width with the
 * margin it had. Pure geometry.
 */
import type { ContentBox } from '@/lib/layer/layerContentBounds';
import type { LayerSetMap } from '@/lib/layer/layerSetTransform';
import type { Layer } from '@/model/Layer';

import { bottom, boxOfPieces, common, mapped, parted, right, type Item, type Piece } from './arrangeInSize';
import type { FrameSize } from './canvasFrame';

/** A band may stand this much short of a side and still be meant to reach it. */
const REACHES = 0.01;
/** Taller than this it is a picture of its own. */
const TALLEST = 0.6;
/** A band may take this much more of the height than it did; in a wide canvas it would else leave the picture no room. */
const MOST_HEIGHT = 1.25;
/** However high the bands are together, the picture beside them keeps this much of its share of the height. */
const LEAST_BETWEEN = 0.85;
/** So near to a side, of the width, a part stands on the margin there. */
const ON_MARGIN = 0.08;

export interface EdgeBand {
  readonly at: 'top' | 'bottom';
  /** The strips of color, from the side of the canvas inward. */
  readonly strips: readonly Item[];
  /** What stands on them. */
  readonly on: readonly Item[];
  /** From the side of the canvas to the inner edge. */
  readonly height: number;
}

/** Color that looks the same when it is drawn wider: a shape without words, or one even color. */
export const canWiden = (layer: Layer) => layer.type === 'raster' && !layer.text && !layer.hasMask && !layer.quad && !layer.rotation
  && (layer.vector !== undefined || (layer.sourceSize.w === 1 && layer.sourceSize.h === 1));

export const runsAcross = (box: ContentBox, { height, width }: FrameSize) => (
  box.x <= width * REACHES && right(box) >= width * (1 - REACHES) && box.h <= height * TALLEST);

/** The bands at the top and at the foot. One that something else touches from outside, such as a person standing on it, is not taken: they stay together. */
export function edgeBands(items: readonly Item[], isBand: (item: Item) => boolean, from: FrameSize): EdgeBand[] {
  const near = Math.min(from.width, from.height) * REACHES;
  const found: EdgeBand[] = [];
  for (const at of ['bottom', 'top'] as const) {
    const free = items.filter((item) => !found.some(({ on, strips }) => strips.includes(item) || on.includes(item)));
    const depth = (box: ContentBox) => (at === 'top' ? { from: box.y, to: bottom(box) } : { from: from.height - bottom(box), to: from.height - box.y });
    const strips: Item[] = [];
    let height = 0;
    for (let next: Item | undefined; (next = free.find((item) => isBand(item) && !strips.includes(item) && depth(item.box).from <= height + near));) {
      strips.push(next);
      height = Math.max(height, depth(next.box).to);
    }
    if (strips.length === 0 || height > from.height * TALLEST) continue;
    const touching = free.filter((item) => !strips.includes(item) && depth(item.box).from < height + near);
    if (touching.every(({ box }) => depth(box).to <= height + near)) found.push({ at, strips, on: touching, height });
  }
  return found;
}

/** How large one of the `bands` and what stands on it are drawn: a whole number of pixels high, so its edge is clean. */
export function bandScale({ height }: EdgeBand, bands: readonly EdgeBand[], from: FrameSize, to: FrameSize, growth: number): number {
  const share = bands.reduce((sum, band) => sum + band.height, 0) / from.height;
  const most = Math.min(MOST_HEIGHT, (1 - LEAST_BETWEEN * (1 - share)) / share);
  const scale = Math.min(growth, to.width / from.width, most * to.height / from.height);
  return Math.max(1, Math.round(height * scale)) / height;
}

/** From one side of the canvas to the other, as high and as far down as `map` has it. */
function widened({ x, w }: ContentBox, map: LayerSetMap, to: FrameSize): LayerSetMap {
  const a = to.width / w;
  return { ...map, a, e: -x * a };
}

/** A strip in its new place; one that was a hair short of the side it stands at reaches it. */
export function stripMap(strip: Item, { at, strips }: EdgeBand, scale: number, from: FrameSize, to: FrameSize): LayerSetMap {
  const { box } = strip, first = strip === strips[0];
  const y0 = at === 'top' && first ? 0 : box.y, y1 = at === 'bottom' && first ? from.height : bottom(box);
  const f = at === 'top' ? 0 : to.height - from.height * scale;
  const d = (y1 - y0) * scale / box.h;
  return widened(box, { a: d, b: 0, c: 0, d, e: 0, f: y0 * scale + f - box.y * d }, to);
}

/** The words beside a band, where they were and where they are, for one margin down the whole picture. */
export interface Lead { readonly was: ContentBox; readonly now: ContentBox }

/** What stands on a band, each as large as the band grew: on the margins it stood on, with the air between shared out as it was. */
export function onBand(pieces: readonly Piece[], { at }: EdgeBand, scale: number, from: FrameSize, to: FrameSize, marginOf: (air: number) => number, lead: Lead | null): (readonly [Piece, LayerSetMap])[] {
  const parts = parted(pieces, 'x').map((part) => ({ part, box: boxOfPieces(part) }));
  if (parts.length === 0) return [];
  const before = Math.max(0, parts[0]!.box.x), after = Math.max(0, from.width - Math.max(...parts.map(({ box }) => right(box))));
  const same = (a: number, b: number) => Math.abs(a - b) <= REACHES * from.width;
  const own = (air: number, led: boolean, now: number) => (air > ON_MARGIN * from.width ? null : led && now <= 2 * marginOf(air) ? now : marginOf(air));
  const start = own(before, lead !== null && same(before, lead.was.x), lead?.now.x ?? 0);
  const end = same(before, after) ? start : own(after, lead !== null && same(after, from.width - right(lead.was)), lead ? to.width - right(lead.now) : 0);
  const gaps = parts.slice(1).map(({ box }, index) => Math.max(0, box.x - right(parts[index]!.box)));
  const size = parts.reduce((sum, { box }) => sum + box.w * scale, 0);
  // One part has nothing to stretch between two margins: it keeps the first.
  const held = parts.length === 1 && start !== null && end !== null ? null : end;
  const loose = gaps.reduce((sum, gap) => sum + gap, 0) + (start === null ? before : 0) + (held === null ? after : 0);
  const share = loose > 0 ? Math.max(0, to.width - size - (start ?? 0) - (held ?? 0)) / loose : 0;
  const f = at === 'top' ? 0 : to.height - from.height * scale;
  let x = start ?? before * share;
  return parts.flatMap(({ box, part }, index) => {
    const map: LayerSetMap = { a: scale, b: 0, c: 0, d: scale, e: x - box.x * scale, f };
    x += box.w * scale + (gaps[index] ?? 0) * share;
    return part.map((piece) => [piece, map] as const);
  });
}

/** A band elsewhere in the picture goes on reaching both sides too, where that runs over nothing it did not lie on. */
export function widenedInPlace(item: Item, items: readonly Item[], mapOf: (item: Item) => LayerSetMap | undefined, isBand: (item: Item) => boolean, from: FrameSize, to: FrameSize): LayerSetMap | null {
  const map = mapOf(item);
  if (!map) return null;
  const wide = widened(item.box, map, to), now = mapped(item.box, wide), was = mapped(item.box, map);
  const clear = items.every((other) => {
    const place = other === item ? undefined : mapOf(other);
    if (!place) return true;
    // A photo beside it that went from side to side as well, and does not now, would stand narrower than the band.
    if (runsAcross(other.box, from) && !isBand(other)) return false;
    const box = mapped(other.box, place);
    return common(box, now) <= common(box, was) + 1e-6 * box.w * box.h;
  });
  return clear ? wide : null;
}
