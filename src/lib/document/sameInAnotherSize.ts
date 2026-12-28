/**
 * Where every layer of a picture lands when the same picture is made in another size: what fills the canvas goes on
 * filling it, and everything on top keeps its proportions, stays whole and keeps its place. Pure model geometry.
 */
import { invertHomography } from '@/lib/homography';
import { unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mappedLayer, settledMaskLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { isPhotoPatch } from '@/lib/layer/photoPatch';
import { horizontalCoverShare } from '@/lib/movingPicture/mainSubjectFocus';
import { moveFloorShadow } from '@/lib/selection/floorShadowMap';
import { moveAddedLight } from '@/model/AddedLight';
import { composeHomography, remapAdjustmentAreas, unitRectMap } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';

import { areaOf, arrangements, bottom, boxOfPieces, common, evenMap, hasWords, linedUp, mapped, placedAt, right, shareOf, type Item, type Piece, type Place } from './arrangeInSize';
import type { FrameSize } from './canvasFrame';
import { planCollage } from './collageInSize';
import { scaledStyles } from './documentGeometry';
import { bandScale, canWiden, edgeBands, onBand, runsAcross, stripMap, widenedInPlace } from './edgeBands';
import { groundRoom, placeWordsOnCalmPhoto, wordsMovedByHand, type GroundLook, type GroundRoom } from './groundRoom';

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
  /** What stands in front of words and lies on the photo: parts cut out of it, and the masks Put Behind made. */
  readonly front: ReadonlySet<string>;
}

/** A layer this close to every edge fills the canvas; so does one that is a rounding step short. */
const COVER_SLACK = 0.01;
/** A logo: no more than this much of a side, of the canvas, and this near a corner (of the short side). */
const CORNER = { side: 0.35, area: 0.06, reach: 0.13 };
/** What overlaps by this much of the smaller one belongs together. */
const TOGETHER = 0.15;

/** Room left around everything, of the short side. */
const MARGIN = 0.06;
/** How much larger than the canvas grew the parts may become, in a canvas of quite another shape: in one of the same shape the picture is just the same. */
const MOST_GROWTH = 1.5;
/** Words on a photo: what lying on a thing costs, and what cutting the thing off does, beside being half as large (0.7). */
const ON_THING = 7, CUT_OFF = 7, MOVED = 0.35, OFF_CENTER = 0.1;
/** Words that began at one margin with what stands on a band leave it only to keep off a thing, not for calmer ground. */
const OFF_MARGIN = 0.7;
/** A small line that cannot be read is as bad as a large one, whatever its share of the words. */
const SMALL_LINE = 0.4;
/** So much of the words behind a thing belongs hidden, as it was. */
const HIDDEN = 3;

const onCanvas = (box: ContentBox, { height, width }: FrameSize): ContentBox | null => {
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  const w = Math.min(width, right(box)) - x, h = Math.min(height, bottom(box)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

function covers(box: ContentBox, { height, width }: FrameSize): boolean {
  const across = width * COVER_SLACK, down = height * COVER_SLACK;
  return box.x <= across && box.y <= down && right(box) >= width - across && bottom(box) >= height - down;
}

/** `at` says which part of a photo too long for the size is shown, from 0, its left or top, to 1. */
function groundMap(from: FrameSize, to: FrameSize, fit: GroundFit, at = 0.5): LayerSetMap {
  const across = to.width / from.width, down = to.height / from.height;
  if (fit === 'stretch') return { a: across, b: 0, c: 0, d: down, e: 0, f: 0 };
  const scale = fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  const share = fit === 'cover' ? at : 0.5;
  return evenMap(scale, (to.width - from.width * scale) * share, (to.height - from.height * scale) * share);
}

/**
 * Where a covering photo sits along its cut side (0 to 1) so `keep` stays inside: 0.5 when it already lies inside,
 * else the smallest move from 0.5 with 4% air of the target's shorter side where there is room; when `keep` is longer
 * than the visible strip, centered sideways, and vertically keeps the top intact while only the chin overflows (~15%)
 * before moving smoothly toward the eyes (~55% down the head) so tight banners frame the face rather than empty headroom.
 */
export function shareToKeep(from: FrameSize, to: FrameSize, keep: ContentBox): number {
  if (!(from.width > 0 && from.height > 0 && to.width > 0 && to.height > 0)) return 0.5;
  const scale = Math.max(to.width / from.width, to.height / from.height);
  const vertical = from.height * scale - to.height > from.width * scale - to.width;
  const span = vertical ? from.height : from.width;
  const vis = (vertical ? to.height : to.width) / scale;
  const spare = span - vis;
  if (spare <= 1e-6 * span) return 0.5;

  const lo = Math.max(0, Math.min(span, vertical ? keep.y : keep.x));
  const hi = Math.max(lo, Math.min(span, vertical ? bottom(keep) : right(keep)));
  const midStart = spare / 2, midEnd = midStart + vis;
  if (lo >= midStart - 1e-6 && hi <= midEnd + 1e-6) return 0.5;

  let start: number;
  if (hi - lo > vis) {
    start = vertical ? lo + Math.max(0, 0.55 * (hi - lo - vis / 0.85)) : (lo + hi - vis) / 2;
  } else {
    const air = (0.04 * Math.min(to.width, to.height)) / scale;
    const wanted = lo < midStart ? lo - air : hi + air - vis;
    start = Math.min(Math.min(spare, lo), Math.max(Math.max(0, hi - vis), wanted));
  }
  return Math.min(1, Math.max(0, start / spare));
}

/** Offsets this close to center keep 0.5 so uneven lighting on centered photos does not pull them off-center. */
export const SUBJECT_CENTER_DEADBAND = 0.14;

/** Sideways covering share from a horizontal subject position (0 to 1), keeping centered subjects at 0.5; vertical stays centered. */
export function shareForSubjectX(x: number, from: FrameSize, to: FrameSize): number {
  if (!Number.isFinite(x) || Math.abs(x - 0.5) <= SUBJECT_CENTER_DEADBAND) return 0.5;
  return horizontalCoverShare(x, from.width, from.height, to.width, to.height);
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
  /** A group that fills the canvas holds the whole picture: what is in it is laid out, not the group. So is what stands on a band. */
  const open = new Set(layers.filter((group) => {
    if (group.type !== 'group') return false;
    const own = layers.filter((layer) => inside(layer, group)), box = unionBox(own.flatMap((layer) => boxes.get(layer.id) ?? []));
    return box !== null && (covers(box, document) || (!group.hasMask && own.some((layer) => canWiden(layer) && boxes.get(layer.id) && runsAcross(boxes.get(layer.id)!, document))));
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

const isBehindMask = (layer: Layer) => layer.type === 'group' && layer.hasMask && layer.maskEnabled && !layer.maskLinked;
const isPixels = (layer: Layer) => layer.type === 'raster' && !layer.text && !layer.vector;

/** Whether two layers have the same frame, so that their pixels lie on one another. */
function liesOn(layer: Layer, photo: Layer): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  return !layer.quad && !photo.quad && near(layer.offset.x, photo.offset.x) && near(layer.offset.y, photo.offset.y)
    && near(layer.size.w, photo.size.w) && near(layer.size.h, photo.size.h) && Math.abs(layer.rotation - photo.rotation) < 1e-3;
}

/** Words, or a small shape that goes with them, such as a line under a headline. */
const isSaying = (members: readonly Layer[], { height, width }: FrameSize) => members.some(({ text }) => text)
  ? members.every(({ text, type, vector }) => text || vector || type !== 'raster')
  : members.some(({ vector }) => vector) && members.every((layer) => (layer.vector || layer.type !== 'raster') && layer.size.w * layer.size.h < 0.02 * width * height);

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

const fromBack = (box: ContentBox, { a, d, e, f }: LayerSetMap): ContentBox => ({ x: (box.x - e) / a, y: (box.y - f) / d, w: box.w / a, h: box.h / d });
const steps = (count: number) => Array.from({ length: count + 1 }, (_, index) => index / count);
const holdsBox = (outer: ContentBox, inner: ContentBox) =>
  inner.x >= outer.x - 1e-3 && inner.y >= outer.y - 1e-3
  && right(inner) <= right(outer) + 1e-3 && bottom(inner) <= bottom(outer) + 1e-3;

/** The words on a photo where they are large, on ground like the one they stood on, with the thing in the photo still in it. */
function onPhoto(pieces: readonly Piece[], from: FrameSize, to: FrameSize, seen: ContentBox, room: ContentBox, most: number, fit: GroundFit, ground: GroundRoom, clear: (places: readonly Place[]) => boolean, side: 0 | 1 | null, offMargin: number, keep: ContentBox | null, document: Document) {
  const laid = arrangements(pieces, from, to, room, most, side);
  const words = pieces.filter(hasWords), box = boxOfPieces(pieces);
  const baseLaid = [...laid];
  if (words.length === pieces.length) {
    const was = { x: side ?? shareOf(box.x, box.w, from.width), y: shareOf(box.y, box.h, from.height) };
    for (let scale = Math.min(most, room.w / box.w, room.h / box.h), least = 0.45 * scale; scale > least; scale *= 0.94) {
      for (const x of new Set([...steps(8), was.x])) for (const y of new Set([...steps(12), was.y])) {
        laid.push({ gain: Math.log(scale / most) - MOVED * Math.hypot(x - was.x, (y - was.y) * 0.6) - (x === was.x ? 0 : offMargin),
          places: [[pieces, placedAt(box, scale, room.x + (room.w - box.w * scale) * x, room.y + (room.h - box.h * scale) * y)]] });
      }
    }
  }
  const before = new Map(words.map((piece) => [piece, { hidden: ground.hidden(piece.box), trouble: ground.trouble(piece.box) }]));
  const free = fit === 'cover' && Math.abs(from.width * to.height - from.height * to.width) > 1e-3 * from.width * to.height;
  const allAts = free ? (keep ? [...new Set([...steps(16), shareToKeep(from, to, keep)])] : steps(16)) : [0.5];
  let keeping = keep && free ? allAts.filter((at) => holdsBox(fromBack(seen, groundMap(from, to, fit, at)), keep)) : [];
  if (keep && free && keeping.length === 0) {
    const vertical = from.height * to.width > from.width * to.height;
    keeping = allAts.filter((at) => {
      const outer = fromBack(seen, groundMap(from, to, fit, at));
      return vertical
        ? keep.y >= outer.y - 1e-3 && bottom(keep) <= bottom(outer) + 1e-3
        : keep.x >= outer.x - 1e-3 && right(keep) <= right(outer) + 1e-3;
    });
  }
  const photos = (keeping.length > 0 ? keeping : free ? steps(16) : [0.5]).map((at) => {
    const map = groundMap(from, to, fit, at);
    return { map, cost: CUT_OFF * (1 - ground.kept(fromBack(seen, map))) + OFF_CENTER * Math.abs(at - 0.5) };
  });
  if (ground.calm && words.length > 0 && words.every((piece) => (before.get(piece)?.hidden ?? 0) <= 0.03)) {
    const calmBest = placeWordsOnCalmPhoto(pieces, from, to, seen, room, most, photos, ground.calm, clear, side, offMargin, wordsMovedByHand(pieces, document), baseLaid, document);
    if (calmBest) return calmBest;
  }
  const area = words.reduce((sum, piece) => sum + areaOf(piece.box), 0);
  let best: { score: number; places: readonly Place[]; photo: LayerSetMap } | null = null;
  for (const { gain, places } of laid.sort((a, b) => b.gain - a.gain)) {
    if (best && gain <= best.score) break;
    if (!clear(places)) continue;
    for (const { cost, map: photo } of photos) {
      let score = gain - cost;
      for (const [part, map] of places) for (const piece of part) {
        const was = before.get(piece);
        if (was === undefined || (best && score <= best.score)) continue;
        const on = fromBack(mapped(piece.box, map), photo), share = Math.max(SMALL_LINE, areaOf(piece.box) / area);
        score -= was.hidden > 0.03 ? HIDDEN * Math.abs(ground.hidden(on) - was.hidden) : ON_THING * share * Math.max(0, ground.trouble(on) - was.trouble);
      }
      if (!best || score > best.score) best = { score, places, photo };
    }
  }
  return best;
}

/** Layers on the canvas in their new places. `boxOf` is what a person sees of a layer; null for one that shows nothing. `look` is a photo they lie on. */
export function planAnotherSize(
  document: Document,
  target: FrameSize,
  fit: GroundFit,
  boxOf: (layer: Layer) => ContentBox | null,
  look: GroundLook | null = null,
  keep: ContentBox | null = null,
  subjectX: number | null = null,
): AnotherSizePlan {
  const collage = planCollage(document, target);
  if (collage) return collage;
  const all = units(document, boxOf);
  const visible = all.filter(({ box }) => box !== null);
  const above = visible.findIndex(({ box }) => !covers(box!, document));
  const grounds = new Set((above < 0 ? visible : visible.slice(0, above)).map(({ id }) => id));
  const share = fit !== 'cover' ? 0.5
    : keep ? shareToKeep(document, target, keep)
    : !look && subjectX !== null ? shareForSubjectX(subjectX, document, target)
    : 0.5;
  let whole = groundMap(document, target, fit, share);
  const stretched = groundMap(document, target, 'stretch');
  const places = new Map<string, LayerSetMap>();
  const items: Item[] = [], front = new Set(document.layers.filter(isBehindMask).map(({ id }) => id));
  // A part cut out of the photo that still lies on it, such as a head in front of the words, stays on it.
  const photos = fit === 'stretch' ? [] : visible.filter(({ id }) => grounds.has(id)).flatMap(({ members }) => members.filter(isPixels));
  const ofPhoto = (members: readonly Layer[]) => members.length === 1 && isPixels(members[0]!) && photos.some((photo) => liesOn(members[0]!, photo));
  for (const { id, box, members } of visible) {
    if (grounds.has(id)) { if (members[0]!.sourceSize.w === 1 && members[0]!.sourceSize.h === 1) places.set(id, stretched); }
    else if (ofPhoto(members)) front.add(members[0]!.id);
    // What was taken out of the photo stays taken out: its patch has no place of its own and goes with the picture under it.
    else if (grounds.size > 0 && members.every(isPhotoPatch)) continue;
    // A border or a shade over everything goes on lying over everything.
    else if (covers(box!, document)) places.set(id, stretched);
    else {
      const seen = onCanvas(box!, document);
      if (seen) items.push({ id, box: seen, kind: isSaying(members, document) ? 'words' : 'thing' });
    }
  }

  const short = Math.min(target.width, target.height);
  const growth = Math.sqrt(target.width * target.height / (document.width * document.height));
  const turned = Math.abs(Math.log(target.width / target.height * document.height / document.width));
  const most = growth * Math.min(MOST_GROWTH, 1 + turned);
  const put = (pieces: readonly Piece[], map: LayerSetMap) => { for (const piece of pieces) for (const { id } of piece.items) places.set(id, map); };
  const wide = new Set(visible.filter(({ box, members }) => members.length === 1 && canWiden(members[0]!) && runsAcross(box!, document)).map(({ id }) => id));
  const isBand = ({ id }: Item) => wide.has(id);
  const bands = edgeBands(items, isBand, document).map((band, _, all) => ({ band, scale: bandScale(band, all, document, target, growth) }));
  const taken = new Set(bands.flatMap(({ band }) => [...band.strips, ...band.on]));
  const bandAt = (side: 'top' | 'bottom') => bands.reduce((sum, { band, scale }) => sum + (band.at === side ? band.height * scale : 0), 0);
  const seen = { x: 0, y: bandAt('top'), w: target.width, h: target.height - bandAt('top') - bandAt('bottom') };
  const pieces = together(items.filter((item) => !taken.has(item)));
  const reach = Math.min(document.width, document.height) * CORNER.reach;
  const cornered = pieces.filter(({ box }) => box.w <= document.width * CORNER.side && box.h <= document.height * CORNER.side
    && areaOf(box) <= document.width * document.height * CORNER.area
    && Math.min(box.x, document.width - right(box)) <= reach && Math.min(box.y, document.height - bottom(box)) <= reach);
  const pins = cornered.length < pieces.length ? cornered : [];
  const rest = pieces.filter((piece) => !pins.includes(piece));

  const pinnedAt = (scale: number) => pins.map(({ box }) => {
    const toRight = document.width - right(box) < box.x, toBottom = document.height - bottom(box) < box.y;
    const inX = Math.max(0, toRight ? document.width - right(box) : box.x) * scale, inY = Math.max(bandAt(toBottom ? 'bottom' : 'top'), Math.max(0, toBottom ? document.height - bottom(box) : box.y) * scale);
    return placedAt(box, scale, toRight ? target.width - inX - box.w * scale : inX, toBottom ? target.height - inY - box.h * scale : inY);
  });
  let pinScale = Math.min(growth, ...pins.map(({ box }) => 0.45 * target.width / box.w), ...pins.map(({ box }) => 0.3 * target.height / box.h));
  const crowded = (maps: readonly LayerSetMap[]) => maps.some((map, a) => maps.some((other, b) => b > a && common(mapped(pins[a]!.box, map), mapped(pins[b]!.box, other)) > 0));
  let pinMaps = pinnedAt(pinScale);
  for (let tries = 0; tries < 12 && crowded(pinMaps); tries += 1) pinMaps = pinnedAt(pinScale *= 0.85);
  pins.forEach((piece, index) => put([piece], pinMaps[index]!));

  // In a canvas of the same shape no wider than it was, so nothing changes; a side they lie on is no margin.
  const marginOf = (...sides: readonly number[]) => {
    const near = Math.min(short * MARGIN, ...sides.filter((air) => air > 0.01 * Math.min(document.width, document.height)).map((air) => air * growth));
    return near + (short * MARGIN - near) * Math.min(1, 4 * turned);
  };
  if (rest.length > 0) {
    const box = boxOfPieces(rest);
    const margin = marginOf(box.x, box.y, document.width - right(box), document.height - bottom(box));
    const pinBoxes = pins.map(({ box: pin }, index) => mapped(pin, pinMaps[index]!));
    const air = short * MARGIN / 2;
    const withAir = ({ h, w, x, y }: ContentBox) => ({ x: x - air, y: y - air, w: w + 2 * air, h: h + 2 * air });
    // Parts laid just under a logo meet its air to the last rounding step.
    const clear = (laid: readonly Place[]) => laid.every(([part, map]) => part.every(({ box: own }) => pinBoxes.every((pin) => common(mapped(own, map), withAir(pin)) <= 1e-6 * areaOf(pin))));
    // Between two high bands the margin takes only part of what little height is left.
    const down = Math.min(margin, seen.h / 8);
    const full = { x: margin, y: seen.y + down, w: target.width - 2 * margin, h: seen.h - 2 * down };
    // Under or over a logo in a corner that they would otherwise run into.
    const top = Math.max(full.y, ...pinBoxes.filter((pin) => pin.y + pin.h / 2 < target.height / 2).map((pin) => bottom(pin) + air));
    const foot = Math.min(bottom(full), ...pinBoxes.filter((pin) => pin.y + pin.h / 2 >= target.height / 2).map((pin) => pin.y - air));
    const rooms = [full, ...(pins.length > 0 && foot - top > target.height * 0.3 ? [{ ...full, y: top, h: foot - top }] : [])];
    const ground = look && fit !== 'stretch' ? groundRoom(look, document, rest.filter(hasWords).map((piece) => piece.box)) : null;
    const said = rest.every(hasWords) ? rest.flatMap(({ items: own }) => own.map(({ box: line }) => line)) : [];
    const beside = bands.flatMap(({ band }) => (band.on.length > 0 ? [unionBox(band.on.map(({ box: own }) => own))!] : []));
    const shared = said.length > 0 && beside.length > 0 ? linedUp([...said, ...beside], document) : null, side = shared ?? linedUp(said, document);
    const found = ground && rooms.map((room) => onPhoto(rest, document, target, seen, room, most, fit, ground, clear, side, shared === null ? 0 : OFF_MARGIN, keep, document)).reduce((a, b) => (b && (!a || b.score > a.score) ? b : a));
    if (found) whole = found.photo;
    const laid = found?.places ?? (() => {
      const ways = rooms.flatMap((room) => arrangements(rest, document, target, room, most, side));
      const free = ways.filter(({ places: way }) => clear(way));
      return (free.length > 0 ? free : ways).reduce((a, b) => (b.gain > a.gain + 1e-6 ? b : a)).places;
    })();
    for (const [part, map] of laid) put(part, map);
  }
  const said = rest.filter(hasWords).flatMap((piece) => piece.items);
  const lead = said.length > 0 ? { was: unionBox(said.map(({ box }) => box))!, now: unionBox(said.map(({ box, id }) => mapped(box, places.get(id)!)))! } : null;
  for (const { band, scale } of bands) {
    for (const strip of band.strips) places.set(strip.id, stripMap(strip, band, scale, document, target));
    for (const [piece, map] of onBand(together(band.on), band, scale, document, target, (air) => Math.max(marginOf(air), air * growth), lead)) put([piece], map);
  }
  for (const item of items) {
    const map = isBand(item) && !taken.has(item) ? widenedInPlace(item, items, ({ id }) => places.get(id), isBand, document, target) : null;
    if (map) places.set(item.id, map);
  }

  const maps = new Map<string, LayerSetMap>();
  let below = whole;
  for (const unit of all) {
    // What draws nothing itself, such as an adjustment, goes with the picture under it; a hidden layer as if it were ground.
    const map = places.get(unit.id) ?? (unit.box === null && unit.members.every(({ type }) => type !== 'raster') ? below : whole);
    below = map;
    // What Put Behind made: its mask is the shape of a thing in the photo, and lies there wherever the words go.
    for (const layer of unit.members) maps.set(layer.id, isBehindMask(layer) ? whole : map);
  }
  const covered = grounds.size > 0 || covers(unionBox(items.map(({ box }) => box)) ?? { x: 0, y: 0, w: 0, h: 0 }, document);
  const ground = new Set(all.filter(({ id }) => grounds.has(id)).flatMap(({ members }) => members.map(({ id }) => id)));
  return { maps, ground, front, bare: items.length === 0, needsFill: covered && (grounds.size === 0 || fit === 'whole') };
}

/**
 * The picture in its new size, as a plan places it. Groups and adjustments go on covering the whole canvas; their masks do
 * not come with them here, and have to be written where they lay: nothing is left of a move.
 */
export function documentInAnotherSize(document: Document, target: FrameSize, { maps }: AnotherSizePlan): Document {
  const size = { w: target.width, h: target.height };
  const layers = document.layers.map((layer): Layer => {
    const map = maps.get(layer.id);
    if (!map) return layer;
    const scale = Math.sqrt(map.a * map.d), styles = scaledStyles(layer.styles, scale);
    if (layer.type === 'raster') return { ...mappedLayer(layer, map) ?? layer, styles };
    // An area is kept as a share of the canvas, which is another one now.
    const back = invertHomography([map.a * document.width, 0, map.e, 0, map.d * document.height, map.f, 0, 0, 1]);
    const effects = back ? remapAdjustmentAreas(layer.effects, composeHomography(back, unitRectMap(0, 0, size.w, size.h))) : layer.effects;
    const settled = settledMaskLayer(layer), { feather = 0 } = settled.maskProperties ?? {};
    const move = ({ x, y }: { x: number; y: number }) => ({ x: map.a * x + map.e, y: map.d * y + map.f }), from = { w: document.width, h: document.height };
    return { ...settled, ...(feather > 0 ? { maskProperties: { ...settled.maskProperties, feather: feather * scale } } : {}), styles, sourceSize: { ...size }, size: { ...size },
      ...(layer.addedLight ? { addedLight: moveAddedLight(layer.addedLight, move, from, size) } : {}), effects: moveFloorShadow(effects, move, from, size) };
  });
  return { ...document, width: target.width, height: target.height, layers, selection: null, guides: [], layoutFrames: [], annotations: [] };
}
