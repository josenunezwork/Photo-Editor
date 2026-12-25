/**
 * The ways the parts of a picture can stand in a canvas of another shape, each with how much it uses the room: as they
 * stood, or the words and the thing beside or over one another, each as large as its own place allows. Pure geometry.
 */
import { unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import type { LayerSetMap } from '@/lib/layer/layerSetTransform';

import type { FrameSize } from './canvasFrame';

type ItemKind = 'thing' | 'words';
export interface Item { readonly id: string; readonly box: ContentBox; readonly kind: ItemKind }
/** Things that lie on one another, such as the words on a button: they are sized and moved as one. */
export interface Piece { readonly items: readonly Item[]; readonly box: ContentBox }
export type Place = readonly [pieces: readonly Piece[], map: LayerSetMap];
export interface Arrangement {
  /** 0 when everything is as large as it may be; each halving of a part costs about a third. */
  readonly gain: number;
  readonly places: readonly Place[];
}

/** A thing this close to a side of the canvas is cut off there, and has to stay on it. */
const ON_SIDE = 0.01;
/** Room between parts, of the short side of the room. */
const GAP = 0.06;
/** Standing the parts the other way round has to make them this much larger to be worth it. */
const REFLOW = Math.log(1.02);
/** A cut-off side in the middle of the canvas looks like a mistake. */
const CUT_SHOWS = 0.8;
/** How much larger the words may grow than the thing beside them, and the other way round. */
const RATIOS = [1, 1.15, 1 / 1.15, 1.3, 1 / 1.3, 1.5, 1 / 1.5, 1.75, 1 / 1.75];
const UNEVEN = 0.25;

export const right = (box: ContentBox) => box.x + box.w;
export const bottom = (box: ContentBox) => box.y + box.h;
export const areaOf = (box: ContentBox) => box.w * box.h;
export const evenMap = (scale: number, e: number, f: number): LayerSetMap => ({ a: scale, b: 0, c: 0, d: scale, e, f });
export const mapped = (box: ContentBox, { a, d, e, f }: LayerSetMap): ContentBox => ({ x: a * box.x + e, y: d * box.y + f, w: a * box.w, h: d * box.h });
/** Sizes a box and puts its top left corner at a point. */
export const placedAt = (box: ContentBox, scale: number, x: number, y: number) => evenMap(scale, x - box.x * scale, y - box.y * scale);

export function common(a: ContentBox, b: ContentBox): number {
  return Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
}

export const hasWords = (piece: Piece) => piece.items.some(({ kind }) => kind === 'words');
const middle = (start: number, size: number) => start + size / 2;
const airBetween = (a: ContentBox, b: ContentBox) => Math.hypot(Math.max(0, a.x - right(b), b.x - right(a)), Math.max(0, a.y - bottom(b), b.y - bottom(a)));

/** The words, and what is laid out with them: a button goes with the headline, a price on or beside the thing with the thing. */
function wordsOf(pieces: readonly Piece[], { height, width }: FrameSize): Piece[] {
  const all = (kind: ItemKind) => pieces.filter((piece) => piece.items.every((item) => item.kind === kind));
  const words = all('words'), things = all('thing');
  const nearest = (piece: Piece, others: readonly Piece[]) => Math.min(...others.map((other) => airBetween(piece.box, other.box)));
  return pieces.filter((piece) => words.includes(piece) || (hasWords(piece) && words.length > 0 && areaOf(piece.box) < 0.08 * width * height
    && (nearest(piece, words) < nearest(piece, things) || things.every(({ box }) => bottom(box) <= piece.box.y || box.y >= bottom(piece.box)))));
}
export const boxOfPieces = (pieces: readonly Piece[]) => unionBox(pieces.map(({ box }) => box))!;

/** Parts with clear air between them along one axis, in order. */
export function parted(pieces: readonly Piece[], axis: 'x' | 'y'): Piece[][] {
  const size = axis === 'x' ? 'w' : 'h';
  const parts: { end: number; pieces: Piece[] }[] = [];
  for (const piece of [...pieces].sort((a, b) => a.box[axis] - b.box[axis])) {
    const last = parts.at(-1);
    const end = piece.box[axis] + piece.box[size];
    if (last && piece.box[axis] < last.end) {
      last.pieces.push(piece);
      last.end = Math.max(last.end, end);
    } else parts.push({ end, pieces: [piece] });
  }
  return parts.map((part) => part.pieces);
}

/** Where a box starts, as a share of the room it leaves: what stood left stays left. */
export const shareOf = (start: number, size: number, whole: number) => (whole - size > whole * 0.02 ? Math.min(1, Math.max(0, start / (whole - size))) : 0.5);

/** The side whose margin several boxes begin at, 0 for the left, or end at, 1 for the right. */
export function linedUp(boxes: readonly ContentBox[], { width }: FrameSize): 0 | 1 | null {
  if (boxes.length < 2) return null;
  const starts = boxes.map(({ x }) => x), ends = boxes.map(right);
  const spread = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
  const before = Math.min(...starts), after = width - Math.max(...ends), even = 0.01 * width;
  if (spread(starts) <= even && spread(starts) < spread(ends) && before <= after) return 0;
  return spread(ends) <= even && spread(ends) < spread(starts) && after <= before ? 1 : null;
}

function sidesOf(box: ContentBox, { height, width }: FrameSize) {
  const across = width * ON_SIDE, down = height * ON_SIDE;
  return { left: box.x <= across, right: right(box) >= width - across, top: box.y <= down, bottom: bottom(box) >= height - down };
}

/** A room that goes on to the canvas side a thing is cut off at. */
function roomTo(room: ContentBox, sides: ReturnType<typeof sidesOf>, to: FrameSize): ContentBox {
  const x = sides.left ? 0 : room.x, y = sides.top ? 0 : room.y;
  return { x, y, w: (sides.right ? to.width : right(room)) - x, h: (sides.bottom ? to.height : bottom(room)) - y };
}

/** Everything as one, no larger than `most`, with the free room shared out as it was; what is lined up on the margin of a `side` stays on it. */
function asOne(pieces: readonly Piece[], from: FrameSize, to: FrameSize, inner: ContentBox, most: number, side: 0 | 1 | null): Arrangement {
  const box = boxOfPieces(pieces), room = roomTo(inner, sidesOf(box, from), to);
  const scale = Math.min(most, room.w / box.w, room.h / box.h);
  const inside = (wanted: number, size: number, near: number, long: number) => Math.min(near + long - size * scale, Math.max(near, wanted));
  const shared = (start: number, size: number, whole: number, next: number) => (next - size * scale) * shareOf(start, size, whole);
  const growth = Math.sqrt(to.width * to.height / (from.width * from.height));
  const x = side === null ? shared(box.x, box.w, from.width, to.width) : side === 0 ? box.x * growth : to.width - (from.width - right(box)) * growth - box.w * scale;
  return { gain: Math.log(scale / most), places: [[pieces, placedAt(box, scale,
    inside(x, box.w, room.x, room.w), inside(shared(box.y, box.h, from.height, to.height), box.h, room.y, room.h))]] };
}

interface Block { readonly parts: readonly { readonly pieces: readonly Piece[]; readonly down: number }[]; readonly box: ContentBox; readonly thing: boolean }

const blockOf = (pieces: readonly Piece[], thing: boolean): Block => ({ parts: [{ pieces, down: 0 }], box: boxOfPieces(pieces), thing });

/** Rows of words closed up over a thing that stood between them. */
function closedUp(pieces: readonly Piece[], thing: ContentBox): Block {
  const rows = parted(pieces, 'y');
  let end: number | null = null, before: ContentBox | null = null;
  const parts = rows.map((row) => {
    const box = boxOfPieces(row);
    // Only where the thing stood is there a hole to close; elsewhere the air between two lines is as it was set.
    const hole = before !== null && bottom(before) <= thing.y + thing.h * 0.25 && box.y >= bottom(thing) - thing.h * 0.25;
    const y: number = end === null || before === null ? box.y : end + (hole ? Math.min(box.y - bottom(before), 0.9 * Math.min(box.h, before.h)) : box.y - bottom(before));
    before = box; end = y + box.h;
    return { pieces: row, down: y - box.y };
  });
  return { parts, box: unionBox(parts.map(({ down, pieces: row }) => ({ ...boxOfPieces(row), y: boxOfPieces(row).y + down })))!, thing: false };
}

const placesOf = (block: Block, scale: number, x: number, y: number): Place[] => {
  const map = placedAt(block.box, scale, x, y);
  return block.parts.map(({ down, pieces }): Place => [pieces, { ...map, f: map.f + down * scale }]);
};

/** Blocks side by side or one under another, words and thing each at their own scale. */
function inLine(blocks: readonly Block[], axis: 'x' | 'y', from: FrameSize, to: FrameSize, inner: ContentBox, most: number): Arrangement {
  const along = axis === 'x', gap = Math.min(inner.w, inner.h) * GAP * (along ? 1.4 : 1);
  const long = (box: ContentBox) => (along ? box.w : box.h), wide = (box: ContentBox) => (along ? box.h : box.w);
  const thing = blocks.find((block) => block.thing), sides = thing && sidesOf(thing.box, from);
  const last = blocks.length - 1, at = thing ? blocks.indexOf(thing) : -1;
  // A cut-off side is kept only where this order puts the thing at that side of the canvas.
  const kept = sides && (along ? { left: sides.left && at === 0, right: sides.right && at === last, top: sides.top && !sides.bottom, bottom: sides.bottom }
    : { left: sides.left && !sides.right, right: sides.right && !sides.left, top: sides.top && at === 0, bottom: sides.bottom && at === last });
  const lost = sides && kept ? (['left', 'right', 'top', 'bottom'] as const).filter((side) => sides[side] && !kept[side]).length : 0;
  const thingRoom = kept ? roomTo(inner, kept, to) : inner;
  const room = kept ? (along ? { ...inner, x: thingRoom.x, w: thingRoom.w } : { ...inner, y: thingRoom.y, h: thingRoom.h }) : inner;
  const free = long(room) - gap * last;
  // Each as large as the room across allows is one more way.
  const alone = (block: Block) => Math.min(most, wide(block.thing ? thingRoom : inner) / wide(block.box));
  const words = blocks.find((block) => !block.thing);
  let best: { readonly gain: number; readonly scaleOf: (block: Block) => number } | null = null;
  for (const ratio of words && thing ? [...RATIOS, Math.min(2, Math.max(0.5, alone(words) / alone(thing)))] : [1]) {
    const share = (block: Block) => (block.thing ? 1 : ratio);
    const scale = Math.min(...blocks.map((block) => alone(block) / share(block)),
      free / blocks.reduce((sum, block) => sum + long(block.box) * share(block), 0));
    const gain = Math.log(scale / most) + (thing ? 0.5 : 1) * Math.log(ratio) - UNEVEN * Math.abs(Math.log(ratio));
    if (!best || gain > best.gain) best = { gain, scaleOf: (block) => scale * share(block) };
  }
  const { gain, scaleOf } = best!;
  const spare = long(room) - blocks.reduce((sum, block) => sum + long(block.box) * scaleOf(block), 0);
  // Air is shared evenly between the parts and beside them, though a tall canvas does not pull them far apart.
  const between = last === 0 ? 0 : Math.max(gap, Math.min(spare / (blocks.length + 1), gap * (along ? 6 : 3)));
  const start = kept?.left && along || kept?.top && !along ? 0 : kept?.right && along || kept?.bottom && !along ? 1 : 0.5;
  let next = (along ? room.x : room.y) + (spare - between * last) * start;
  const places = blocks.flatMap((block) => {
    const scale = scaleOf(block), w = block.box.w * scale, h = block.box.h * scale, own = block.thing ? thingRoom : inner;
    const across = !block.thing ? 0.5 : along ? (kept?.bottom ? 1 : kept?.top ? 0 : 0.5) : kept?.left ? 0 : kept?.right ? 1 : 0.5;
    const here = next;
    next += (along ? w : h) + between;
    return along ? placesOf(block, scale, here, own.y + (own.h - h) * across) : placesOf(block, scale, own.x + (own.w - w) * across, here);
  });
  return { gain: gain - lost * CUT_SHOWS, places };
}

/** Every way worth looking at. The first keeps the picture as it was. */
export function arrangements(pieces: readonly Piece[], from: FrameSize, to: FrameSize, room: ContentBox, most: number, side: 0 | 1 | null): Arrangement[] {
  const one = asOne(pieces, from, to, room, most, side);
  const words = wordsOf(pieces, from), things = pieces.filter((piece) => !words.includes(piece));
  const lines = (blocks: readonly Block[], axis: 'x' | 'y', was: boolean): Arrangement => {
    const laid = inLine(blocks, axis, from, to, room, most);
    return was ? laid : { ...laid, gain: laid.gain - REFLOW };
  };
  if (words.length === 0 || things.length === 0) {
    const across = parted(pieces, 'x'), down = parted(pieces, 'y');
    const taller = to.width / to.height < from.width / from.height;
    if (taller && across.length > 1) return [one, lines(across.map((part) => blockOf(part, false)), 'y', false)];
    if (!taller && things.length > 0 && down.length > 1) {
      // Without words to tell by, the largest part is the thing and the others go beside it.
      const main = down.reduce((large, row) => (areaOf(boxOfPieces(row)) > areaOf(boxOfPieces(large)) ? row : large));
      const beside = pieces.filter((piece) => !main.includes(piece)), thing = blockOf(main, true), rest = closedUp(beside, thing.box);
      return [one, lines(middle(rest.box.x, rest.box.w) <= middle(thing.box.x, thing.box.w) + from.width * 0.1 ? [rest, thing] : [thing, rest], 'x', false)];
    }
    return [one];
  }
  const thing = blockOf(things, true), saying = closedUp(words, thing.box);
  const box = boxOfPieces(words);
  // Words set over part of the thing belong just there.
  if (words.some((piece) => things.some((other) => common(piece.box, other.box) > 0.05 * areaOf(piece.box)))) return [one];
  const above = words.filter((piece) => middle(piece.box.y, piece.box.h) < thing.box.y), below = words.filter((piece) => middle(piece.box.y, piece.box.h) > bottom(thing.box));
  const wasDown = above.length + below.length === words.length;
  const wordsFirst = middle(box.x, box.w) <= middle(thing.box.x, thing.box.w) + from.width * 0.1;
  const rows = wasDown && above.length > 0 && below.length > 0 ? [blockOf(above, false), thing, blockOf(below, false)]
    : (wasDown ? above.length > 0 : wordsFirst) ? [blockOf(words, false), thing] : [thing, blockOf(words, false)];
  return [one, lines(wordsFirst ? [saying, thing] : [thing, saying], 'x', !wasDown), lines(rows, 'y', wasDown)];
}
