/**
 * Where every layer of a picture lands when the same picture is made in another size: what fills the canvas goes on
 * filling it, and everything on top keeps its proportions, stays whole and keeps its place. Pure model geometry.
 */
import { invertHomography } from '@/lib/homography';
import { unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mappedLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { moveFloorShadow } from '@/lib/selection/floorShadowMap';
import { composeHomography, remapAdjustmentAreas, unitRectMap } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { scaledStyles } from './documentGeometry';
import type { FrameSize } from './canvasFrame';

/** How the ground meets the new shape: covering it, or whole with room beside it. An even or graded one is stretched. */
export type GroundFit = 'cover' | 'stretch' | 'whole';

export interface AnotherSizePlan {
  readonly maps: ReadonlyMap<string, LayerSetMap>;
  /** The layers that fill the canvas, under everything else. */
  readonly ground: ReadonlySet<string>;
  /** Nothing lies on the ground: the picture is one photo. */
  readonly bare: boolean;
  /** The new canvas has room nothing covers, though the picture had none. */
  readonly needsFill: boolean;
}

interface Item { readonly id: string; readonly box: ContentBox }
/** Things that lie on one another, such as the words on a button: they are sized and moved as one. */
interface Piece { readonly items: readonly Item[]; readonly box: ContentBox }

/** A layer this close to every edge fills the canvas; so does one that is a rounding step short. */
const COVER_SLACK = 0.01;
/** A logo: no more than this much of a side, of the canvas, and this near a corner (of the short side). */
const CORNER = { side: 0.35, area: 0.06, reach: 0.13 };
/** What overlaps by this much of the smaller one belongs together. */
const TOGETHER = 0.15;
/** Room left around everything, of the short side. */
const MARGIN = 0.06;
/** Standing the parts the other way round has to make them this much larger to be worth it. */
const WORTH_REFLOW = 1.2;
/** Larger than the canvas grew by this much is no longer the same picture. */
const MOST_GROWTH = 1.2;

const right = (box: ContentBox) => box.x + box.w;
const bottom = (box: ContentBox) => box.y + box.h;
const areaOf = (box: ContentBox) => box.w * box.h;
const evenMap = (scale: number, e: number, f: number): LayerSetMap => ({ a: scale, b: 0, c: 0, d: scale, e, f });
const mapped = (box: ContentBox, { a, d, e, f }: LayerSetMap): ContentBox => ({ x: a * box.x + e, y: d * box.y + f, w: a * box.w, h: d * box.h });
/** Sizes a box and puts its top left corner at a point. */
const placedAt = (box: ContentBox, scale: number, x: number, y: number) => evenMap(scale, x - box.x * scale, y - box.y * scale);

function common(a: ContentBox, b: ContentBox): number {
  return Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
}

const onCanvas = (box: ContentBox, { height, width }: FrameSize): ContentBox | null => {
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  const w = Math.min(width, right(box)) - x, h = Math.min(height, bottom(box)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

function covers(box: ContentBox, { height, width }: FrameSize): boolean {
  const across = width * COVER_SLACK, down = height * COVER_SLACK;
  return box.x <= across && box.y <= down && right(box) >= width - across && bottom(box) >= height - down;
}

function groundMap(from: FrameSize, to: FrameSize, fit: GroundFit): LayerSetMap {
  const across = to.width / from.width, down = to.height / from.height;
  if (fit === 'stretch') return { a: across, b: 0, c: 0, d: down, e: 0, f: 0 };
  const scale = fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  return evenMap(scale, (to.width - from.width * scale) / 2, (to.height - from.height * scale) / 2);
}

/** The layers that move as one: a group, or a layer with everything clipped to it, by the id of the lowest of them. */
function units(document: Document, boxOf: (layer: Layer) => ContentBox | null) {
  const { layers } = document;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const hidden = (layer: Layer): boolean => {
    for (let at: Layer | undefined = layer, steps = 0; at && steps < 64; at = at.parentId ? byId.get(at.parentId) : undefined, steps += 1) if (!at.visible) return true;
    return false;
  };
  const boxes = new Map(layers.map((layer) => [layer.id, layer.type === 'raster' && !layer.clipToBelow && !hidden(layer) ? boxOf(layer) : null]));
  const inside = (layer: Layer, group: Layer): boolean => {
    for (let at: Layer | undefined = layer, steps = 0; at && steps < 64; at = at.parentId ? byId.get(at.parentId) : undefined, steps += 1) if (at.id === group.id) return true;
    return false;
  };
  /** A group that fills the canvas holds the whole picture: what is in it is laid out, not the group. */
  const open = new Set(layers.filter((group) => {
    if (group.type !== 'group') return false;
    const box = unionBox(layers.flatMap((layer) => (inside(layer, group) ? boxes.get(layer.id) ?? [] : [])));
    return box !== null && covers(box, document);
  }).map(({ id }) => id));
  const unitOf = (layer: Layer): string => {
    const base = layer.clipToBelow ? clippingBaseForLayer(layers, layer.id) ?? layer : layer;
    let unit = base;
    for (let at: Layer | undefined = base, steps = 0; at && steps < 64; at = at.parentId ? byId.get(at.parentId) : undefined, steps += 1) if (!open.has(at.id)) unit = at;
    return unit.id;
  };
  const members = new Map<string, Layer[]>();
  for (const layer of layers) {
    const id = unitOf(layer);
    members.set(id, [...members.get(id) ?? [], layer]);
  }
  return [...members].map(([id, own]) => ({ id, members: own, box: unionBox(own.flatMap((layer) => boxes.get(layer.id) ?? [])) }));
}

function together(items: readonly Item[]): Piece[] {
  let pieces: Piece[] = items.map((item) => ({ items: [item], box: item.box }));
  for (let index = 0; index < pieces.length;) {
    const one = pieces[index]!;
    const other = pieces.findIndex((piece, at) => at > index
      && piece.items.some((a) => one.items.some((b) => common(a.box, b.box) >= TOGETHER * Math.min(areaOf(a.box), areaOf(b.box)))));
    if (other < 0) { index += 1; continue; }
    const joined = [...one.items, ...pieces[other]!.items];
    pieces = pieces.filter((_, at) => at !== other).map((piece) => (piece === one ? { items: joined, box: unionBox(joined.map(({ box }) => box))! } : piece));
    index = 0;
  }
  return pieces;
}

/** Parts with clear air between them along one axis, in order. */
function parted(pieces: readonly Piece[], axis: 'x' | 'y'): Piece[][] {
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

const boxOfPieces = (pieces: readonly Piece[]) => unionBox(pieces.map(({ box }) => box))!;
type Place = readonly [pieces: readonly Piece[], map: LayerSetMap];

/** Everything as one, no larger than `most`, with the free room shared out as it was: what stood left stays left. */
function asOne(pieces: readonly Piece[], from: FrameSize, room: ContentBox, most: number): { scale: number; places: Place[] } {
  const box = boxOfPieces(pieces);
  const scale = Math.min(most, room.w / box.w, room.h / box.h);
  const share = (start: number, size: number, whole: number) => (whole - size > whole * 0.02 ? Math.min(1, Math.max(0, start / (whole - size))) : 0.5);
  return { scale, places: [[pieces, placedAt(box, scale,
    room.x + (room.w - box.w * scale) * share(box.x, box.w, from.width), room.y + (room.h - box.h * scale) * share(box.y, box.h, from.height))]] };
}

/** Parts that stood side by side one under another, in the order they are read. */
function stacked(pieces: readonly Piece[], room: ContentBox, most: number): { scale: number; places: Place[] } | null {
  const parts = parted(pieces, 'x');
  if (parts.length < 2) return null;
  const boxes = parts.map(boxOfPieces);
  const gap = Math.min(room.w, room.h) * 0.06;
  const scale = Math.min(most, room.w / Math.max(...boxes.map(({ w }) => w)), (room.h - gap * (parts.length - 1)) / boxes.reduce((sum, { h }) => sum + h, 0));
  const used = boxes.reduce((sum, { h }) => sum + h * scale, 0);
  // Spare room goes between the parts too, so a tall canvas does not leave them huddled in its middle.
  const air = Math.min(gap * 3, (room.h - used) / (parts.length + 1));
  const between = Math.max(gap, air);
  let y = room.y + (room.h - used - between * (parts.length - 1)) / 2;
  return { scale, places: parts.map((part, index): Place => {
    const box = boxes[index]!;
    const place = placedAt(box, scale, room.x + (room.w - box.w * scale) / 2, y);
    y += box.h * scale + between;
    return [part, place];
  }) };
}

/** The largest picture beside all the rest, which closes up over the place it leaves. */
function sideBySide(pieces: readonly Piece[], room: ContentBox, most: number): { scale: number; places: Place[] } | null {
  const rows = parted(pieces, 'y');
  if (rows.length < 2) return null;
  const main = rows.reduce((large, row) => (areaOf(boxOfPieces(row)) > areaOf(boxOfPieces(large)) ? row : large));
  const rest = rows.filter((row) => row !== main);
  const mainBox = boxOfPieces(main);
  const gapDown = Math.min(...rows.slice(1).map((row, index) => boxOfPieces(row).y - bottom(boxOfPieces(rows[index]!))));
  let end: number | null = null;
  const shifts = rest.map((row) => {
    const box = boxOfPieces(row);
    const y = end === null ? box.y : end + Math.max(gapDown, 0);
    end = y + box.h;
    return y - box.y;
  });
  const restBox = unionBox(rest.map((row, index) => ({ ...boxOfPieces(row), y: boxOfPieces(row).y + shifts[index]! })))!;
  const gap = room.w * 0.05;
  const scale = Math.min(most, (room.w - gap) / (mainBox.w + restBox.w), room.h / Math.max(mainBox.h, restBox.h));
  const [first, second] = rows[0] === main ? [mainBox, restBox] : [restBox, mainBox];
  const spare = (room.w - (first.w + second.w) * scale) / 3;
  const between = Math.max(gap, spare);
  const left = room.x + (room.w - (first.w + second.w) * scale - between) / 2;
  const at = (box: ContentBox, x: number) => placedAt(box, scale, x, room.y + (room.h - box.h * scale) / 2);
  const maps = [at(first, left), at(second, left + first.w * scale + between)] as const;
  const [mainMap, restMap] = first === mainBox ? maps : [maps[1], maps[0]];
  return { scale, places: [[main, mainMap], ...rest.map((row, index): Place => [row, { ...restMap, f: restMap.f + shifts[index]! * scale }])] };
}

/** Layers on the canvas in their new places. `boxOf` is what a person sees of a layer; null for one that shows nothing. */
export function planAnotherSize(document: Document, target: FrameSize, fit: GroundFit, boxOf: (layer: Layer) => ContentBox | null): AnotherSizePlan {
  const all = units(document, boxOf);
  const visible = all.filter(({ box }) => box !== null);
  const above = visible.findIndex(({ box }) => !covers(box!, document));
  const grounds = new Set((above < 0 ? visible : visible.slice(0, above)).map(({ id }) => id));
  const whole = groundMap(document, target, fit);
  const stretched = groundMap(document, target, 'stretch');
  const places = new Map<string, LayerSetMap>();
  const items: Item[] = [];
  for (const { id, box, members } of visible) {
    if (grounds.has(id)) places.set(id, members[0]!.sourceSize.w === 1 && members[0]!.sourceSize.h === 1 ? stretched : whole);
    // A border or a shade over everything goes on lying over everything.
    else if (covers(box!, document)) places.set(id, stretched);
    else {
      const seen = onCanvas(box!, document);
      if (seen) items.push({ id, box: seen });
    }
  }

  const short = Math.min(target.width, target.height);
  const margin = short * MARGIN;
  const growth = Math.sqrt(target.width * target.height / (document.width * document.height));
  const put = (pieces: readonly Piece[], map: LayerSetMap) => { for (const piece of pieces) for (const { id } of piece.items) places.set(id, map); };
  const pieces = together(items);
  const reach = Math.min(document.width, document.height) * CORNER.reach;
  const cornered = pieces.filter(({ box }) => box.w <= document.width * CORNER.side && box.h <= document.height * CORNER.side
    && areaOf(box) <= document.width * document.height * CORNER.area
    && Math.min(box.x, document.width - right(box)) <= reach && Math.min(box.y, document.height - bottom(box)) <= reach);
  const pins = cornered.length < pieces.length ? cornered : [];
  const rest = pieces.filter((piece) => !pins.includes(piece));

  const pinnedAt = (scale: number) => pins.map(({ box }) => {
    const toRight = document.width - right(box) < box.x, toBottom = document.height - bottom(box) < box.y;
    const inX = Math.max(0, toRight ? document.width - right(box) : box.x) * scale, inY = Math.max(0, toBottom ? document.height - bottom(box) : box.y) * scale;
    return placedAt(box, scale, toRight ? target.width - inX - box.w * scale : inX, toBottom ? target.height - inY - box.h * scale : inY);
  });
  let pinScale = Math.min(growth, ...pins.map(({ box }) => 0.45 * target.width / box.w), ...pins.map(({ box }) => 0.3 * target.height / box.h));
  const crowded = (maps: readonly LayerSetMap[]) => maps.some((map, a) => maps.some((other, b) => b > a && common(mapped(pins[a]!.box, map), mapped(pins[b]!.box, other)) > 0));
  let pinMaps = pinnedAt(pinScale);
  for (let tries = 0; tries < 12 && crowded(pinMaps); tries += 1) pinMaps = pinnedAt(pinScale *= 0.85);
  pins.forEach((piece, index) => put([piece], pinMaps[index]!));

  if (rest.length > 0) {
    const pinBoxes = pins.map(({ box }, index) => mapped(box, pinMaps[index]!));
    const air = margin / 2;
    const withAir = ({ h, w, x, y }: ContentBox) => ({ x: x - air, y: y - air, w: w + 2 * air, h: h + 2 * air });
    const layOut = (room: ContentBox) => {
      const one = asOne(rest, document, room, growth * MOST_GROWTH);
      const turned = target.width / target.height < document.width / document.height ? stacked(rest, room, growth * MOST_GROWTH) : sideBySide(rest, room, growth * MOST_GROWTH);
      return turned && turned.scale > one.scale * WORTH_REFLOW ? turned : one;
    };
    const clear = ({ places: laid }: { places: Place[] }) => laid.every(([part, map]) => part.every(({ box }) => pinBoxes.every((pin) => common(mapped(box, map), withAir(pin)) === 0)));
    const full = { x: margin, y: margin, w: target.width - 2 * margin, h: target.height - 2 * margin };
    let laid = layOut(full);
    // Under or over a logo in a corner that they would otherwise run into.
    if (!clear(laid)) {
      const top = Math.max(full.y, ...pinBoxes.filter((pin) => pin.y + pin.h / 2 < target.height / 2).map((pin) => bottom(pin) + air));
      const foot = Math.min(bottom(full), ...pinBoxes.filter((pin) => pin.y + pin.h / 2 >= target.height / 2).map((pin) => pin.y - air));
      if (foot - top > target.height * 0.3) laid = layOut({ ...full, y: top, h: foot - top });
    }
    for (const [part, map] of laid.places) put(part, map);
  }

  const maps = new Map<string, LayerSetMap>();
  let below = whole;
  for (const unit of all) {
    // What draws nothing itself, such as an adjustment, goes with the picture under it; a hidden layer as if it were ground.
    const map = places.get(unit.id) ?? (unit.box === null && unit.members.every(({ type }) => type !== 'raster') ? below : whole);
    below = map;
    for (const layer of unit.members) maps.set(layer.id, map);
  }
  const covered = grounds.size > 0 || covers(unionBox(items.map(({ box }) => box)) ?? { x: 0, y: 0, w: 0, h: 0 }, document);
  const ground = new Set(all.filter(({ id }) => grounds.has(id)).flatMap(({ members }) => members.map(({ id }) => id)));
  return { maps, ground: ground, bare: items.length === 0, needsFill: covered && (grounds.size === 0 || fit === 'whole') };
}

/** The picture in its new size, as a plan places it. Groups and adjustments go on covering the whole canvas; their masks do not come with them here. */
export function documentInAnotherSize(document: Document, target: FrameSize, { maps }: AnotherSizePlan): Document {
  const size = { w: target.width, h: target.height };
  const layers = document.layers.map((layer): Layer => {
    const map = maps.get(layer.id);
    if (!map) return layer;
    const styles = scaledStyles(layer.styles, Math.sqrt(map.a * map.d));
    if (layer.type === 'raster') return { ...mappedLayer(layer, map) ?? layer, styles };
    // An area is kept as a share of the canvas, which is another one now.
    const back = invertHomography([map.a * document.width, 0, map.e, 0, map.d * document.height, map.f, 0, 0, 1]);
    const effects = back ? remapAdjustmentAreas(layer.effects, composeHomography(back, unitRectMap(0, 0, size.w, size.h))) : layer.effects;
    return { ...layer, styles, sourceSize: { ...size }, size: { ...size }, offset: { x: 0, y: 0 },
      effects: moveFloorShadow(effects, ({ x, y }) => ({ x: map.a * x + map.e, y: map.d * y + map.f }), { w: document.width, h: document.height }, size) };
  });
  return { ...document, width: target.width, height: target.height, layers, selection: null, guides: [], layoutFrames: [], annotations: [] };
}
