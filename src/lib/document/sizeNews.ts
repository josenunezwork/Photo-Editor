/**
 * What one size of a picture has that another one lacks: a part of a layer changed here, a layer more, a layer fewer.
 * Where both were changed, it says so and decides nothing. Place and size are each size's own and are never compared.
 */
import { isRecord } from '@/lib/guards';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer, type TextContent, type TextRunStyle } from '@/model/Layer';
import { layerKey, LINKED_PARTS, type AgreedLayer, type AgreedPart, type LinkedPart, type SizeLink } from '@/model/SizeLink';
import type { VectorContent } from '@/model/VectorContent';

import { MOST_SEEN } from './sizeLinkFile';

/** Prints of the pixels a layer shows and of its mask; '' for the one it has none of. */
export interface PixelPrints { readonly picture: string; readonly mask: string }
export interface SizeInHand {
  readonly document: Document;
  readonly link: SizeLink;
  /** Null while nobody has read them; they count as unchanged then. */
  readonly pixels: (layer: Layer) => PixelPrints | null;
}
type LayerParts = Readonly<Partial<Record<LinkedPart, string>>>;

export type SizeNews =
  | { readonly kind: 'part' | 'both'; readonly key: string; readonly part: LinkedPart; readonly from: Layer; readonly to: Layer }
  | { readonly kind: 'new'; readonly key: string; readonly from: Layer }
  /** `changedHere`: a person had worked on it in the size that is to lose it. */
  | { readonly kind: 'gone'; readonly key: string; readonly to: Layer; readonly changedHere?: true };

/** Two sizes went different ways, and only the person knows which one is right. */
export const isQuestion = (item: SizeNews): boolean => item.kind === 'both' || (item.kind === 'gone' && item.changedHere === true);

/** Two lanes of 32 bits over whole numbers: quick enough for every pixel of a photo, and two photos do not meet in it. */
function printOf(count: number, at: (index: number) => number): string {
  let a = 0x811c9dc5 ^ count, b = 0x9e3779b9 ^ count;
  for (let index = 0; index < count; index += 1) {
    const value = at(index);
    a = Math.imul(a ^ value, 0x85ebca6b); a ^= a >>> 15;
    b = Math.imul(b ^ value, 0xc2b2ae35); b ^= b >>> 13;
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}
const printText = (text: string): string => printOf(text.length, (index) => text.charCodeAt(index));

type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray };
const sizePrint = ({ height, width }: Pixels) => width.toString(36) + '.' + height.toString(36) + '-';
export function printPicture(picture: Pixels): string {
  const { data } = picture;
  // A view over whole pixels has to start on one.
  const bytes = data.byteOffset % 4 === 0 ? data : data.slice();
  const pixels = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
  // What is quite clear has no color, whatever is left in it.
  return sizePrint(picture) + printOf(pixels.length, (index) => { const pixel = pixels[index]!; return pixel >>> 24 === 0 ? 0 : pixel; });
}
export const printMask = (mask: Pixels): string => sizePrint(mask) + printOf(mask.width * mask.height, (index) => mask.data[index * 4]!);

/** One spelling for each value, whether it was just made or came out of a file: names in order, nothing that is not said. */
function plain(value: unknown): unknown {
  if (typeof value === 'number') return Number(value.toPrecision(6));
  if (Array.isArray(value)) return value.map(plain);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, entry]) => [name, plain(entry)]));
}
const print = (value: unknown): string => printText(JSON.stringify(plain(value)));

/** How words look, whatever their size: lengths are told in heights of the type. */
function typeOf(text: TextContent): unknown {
  const share = (length: number | undefined) => Math.round((length ?? 0) / text.fontSize * 50) / 50;
  const style = (run: TextRunStyle) => ({
    ...run,
    ...(run.fontSize === undefined ? {} : { fontSize: share(run.fontSize) }),
    ...(run.letterSpacing === undefined ? {} : { letterSpacing: share(run.letterSpacing) }),
    ...(run.baselineShift === undefined ? {} : { baselineShift: share(run.baselineShift) }),
  });
  return [
    text.fontFamily, text.color.toLowerCase(), text.align, text.bold, text.italic, text.fontWeight ?? (text.bold ? 700 : 400), text.fontStretch ?? 100,
    text.lineHeight, text.underline === true, text.strikethrough === true, text.caps ?? 'none',
    [text.letterSpacing, text.baselineShift, text.spaceBefore, text.spaceAfter, text.firstLineIndent].map(share),
    (text.runs ?? []).map((run) => ({ ...run, style: style(run.style) })),
    (text.paragraphs ?? []).map(({ index, style: own }) => [index, own.align, share(own.spaceBefore), share(own.spaceAfter), share(own.firstLineIndent)]),
  ];
}

interface Frame { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** The box round the points of a shape, without its line. */
export function shapeFrame({ shapes }: VectorContent): Frame {
  const points = shapes.flatMap(({ path }) => path.subpaths.flatMap(({ anchors }) => anchors));
  const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return points.length === 0 ? { x: 0, y: 0, w: 0, h: 0 } : { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export const frameScale = ({ h, w }: Frame): number => (w > 0 && h > 0 ? Math.sqrt(w * h) : Math.max(w, h)) || 1;

/** The outline of a shape in its own box, so that one made larger is still the same shape. */
function outlineOf(content: VectorContent): string {
  const box = shapeFrame(content);
  const at = ({ x, y }: { x: number; y: number }) => [Math.round((x - box.x) / (box.w || 1) * 500) / 500, Math.round((y - box.y) / (box.h || 1) * 500) / 500];
  return print(content.shapes.map(({ path }) => path.subpaths.map(({ anchors, closed }) => [closed, anchors.map((anchor) => [
    at(anchor), anchor.hIn ? at(anchor.hIn) : 0, anchor.hOut ? at(anchor.hOut) : 0])])));
}
function shapeOf(content: VectorContent): unknown {
  const scale = frameScale(shapeFrame(content)), share = (length: number) => Math.round(length / scale * 500) / 500;
  return [outlineOf(content), content.shapes.map(({ fill, stroke }) => [
    fill, stroke.enabled ? { ...stroke, width: share(stroke.width), dash: stroke.dash && { pattern: stroke.dash.pattern.map(share), offset: share(stroke.dash.offset) } } : 0])];
}

const areaPrints = new WeakMap<object, string>();
function lookOf(node: AdjustmentNode): unknown {
  const record = node.area ? resolveAdjustmentArea(node.area) : null;
  if (record && !areaPrints.has(record)) areaPrints.set(record, printOf(record.data.length, (index) => record.data[index]!));
  const { assetId: _assetId, ...params } = node.params;
  return [node.type, node.enabled, node.opacity ?? 1, node.params.digest ? params : node.params,
    node.area ? [record && areaPrints.get(record), Object.values(node.area.map).map((value) => Math.round(Number(value) * 1000) / 1000)] : 0];
}

const madeOf = new WeakMap<Layer, LayerParts>();
/** The parts that are written in the layer itself, one print each. */
function writtenParts(layer: Layer): LayerParts {
  const known = madeOf.get(layer);
  if (known) return known;
  const parts: LayerParts = {
    ...(layer.type === 'raster' ? { madeOf: layer.text ? 'words' : layer.vector ? 'shape' : 'picture' } : {}),
    ...(layer.text ? { words: printText(layer.text.content), type: print(typeOf(layer.text)) } : {}),
    ...(layer.vector && !layer.text ? { shape: print(shapeOf(layer.vector)) } : {}),
    looks: print(layer.effects.map(lookOf)),
    styles: print(layer.styles.map(({ enabled, params, type }) => [type, enabled, params])),
    mix: print([layer.opacity, layer.blendMode, layer.blendIf, layer.clipToBelow, layer.adjustmentScope, layer.adjustmentSelection]),
    shown: layer.visible ? 'shown' : 'hidden',
  };
  madeOf.set(layer, parts);
  return parts;
}

/** Whether a layer's picture is its own, not drawn from words or a shape. */
export const hasOwnPicture = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector;

const NO_MASK = 'none';
/** Every part of a layer as it is here now. Pixels nobody has read are taken to be the ones last agreed on, and left out when there are none. */
function partsNow({ link, pixels }: SizeInHand, layer: Layer): LayerParts {
  const agreed = link.layers[layerKey(link, layer.id)]?.parts;
  const read = pixels(layer);
  const { density = 1, feather = 0, inverted = false } = layer.maskProperties ?? {};
  const picture = read?.picture ?? agreed?.picture?.own, mask = read?.mask ?? agreed?.mask?.own.split('/')[1];
  return {
    ...writtenParts(layer),
    ...(hasOwnPicture(layer) && picture !== undefined ? { picture } : {}),
    ...(!layer.hasMask ? { mask: NO_MASK } : mask !== undefined ? { mask: print([layer.maskEnabled, inverted, density, Math.round(feather)]) + '/' + mask } : {}),
    group: layer.parentId ? layerKey(link, layer.parentId) : 'top',
  };
}

/** A value that comes back later is another turn of it: 21 June, 28 June and 21 June again are three versions. */
const TURN = '~';
const valueOf = (version: string): string => version.split(TURN)[0]!;
const nextTurn = (version: string, now: string): string => now + TURN + (Number(version.split(TURN)[1] ?? 0) + 1).toString();

interface Held { readonly version: string; readonly changedHere: boolean; readonly seen: readonly string[] }
function held(mark: AgreedPart | undefined, now: string): Held {
  if (!mark) return { version: now, changedHere: true, seen: [] };
  const seen = mark.seen ?? [];
  return mark.own === now ? { version: mark.version, changedHere: false, seen } : { version: nextTurn(mark.version, now), changedHere: true, seen: [...seen, mark.version] };
}
const isSame = (a: Held, b: Held): boolean => valueOf(a.version) === valueOf(b.version);
/** What a size has now, told so that sizes can be compared. One that went its own way has written down what the others had. */
const valueHere = (mark: AgreedPart | undefined, now: string): string => (mark?.ownWay ? now : valueOf(held(mark, now).version));
/** The same value as a version that comes after all this size has seen. */
const again = (mark: AgreedPart, now: string): Held => ({ version: nextTurn(mark.version, valueHere(mark, now)), changedHere: true, seen: [...mark.seen ?? [], mark.version] });

function partNews(giver: string, his: AgreedPart | undefined, hisNow: string, mine: AgreedPart | undefined, mineNow: string): 'part' | 'both' | null {
  // Neither ever agreed on it: a file from before this part was compared. And what was meant for one size only stays in it.
  if ((!his && !mine) || his?.ownWay) return null;
  const theirs = held(his, hisNow), own = held(mine, mineNow);
  if (isSame(theirs, own) || own.seen.includes(theirs.version)) return null;
  const isOld = theirs.seen.includes(own.version) || (mine !== undefined && !own.changedHere && mine.by === giver);
  return isOld && !mine?.ownWay ? 'part' : 'both';
}

/** A layer that `giver` took out, and whether it is something here that the giver never had. */
function goneFrom(giver: SizeInHand, receiver: SizeInHand, key: string, to: Layer): SizeNews {
  const his = giver.link.layers[key]?.parts ?? {}, marks = receiver.link.layers[key]?.parts ?? {}, now = partsNow(receiver, to);
  const changedHere = LINKED_PARTS.some((part) => {
    const mark = marks[part], known = his[part];
    if (part === 'group' || part === 'shown' || !mark || now[part] === undefined) return false;
    const own = held(mark, now[part]);
    return own.changedHere || mark.ownWay === true || (known !== undefined && mark.by !== giver.link.size && valueOf(known.version) !== valueOf(own.version) && !known.seen?.includes(own.version));
  });
  return { kind: 'gone', key, to, ...(changedHere ? { changedHere } : {}) };
}

const byKey = ({ document, link }: SizeInHand) => new Map(document.layers.map((layer) => [layerKey(link, layer.id), layer]));

/** What `giver` has for `receiver`, in the order of the giver's layers, then what is to go. */
export function newsFor(giver: SizeInHand, receiver: SizeInHand): SizeNews[] {
  const news: SizeNews[] = [];
  const his = byKey(giver), mine = byKey(receiver);
  for (const [key, from] of his) {
    const to = mine.get(key), agreed = receiver.link.layers[key], given = giver.link.layers[key];
    if (given?.alone || agreed?.alone) continue;
    if (!to) {
      // One a person took out here stays out; one that only followed the giver comes back with it.
      if (!agreed || (agreed.gone && agreed.by === giver.link.size)) news.push({ kind: 'new', key, from });
      continue;
    }
    const now = partsNow(giver, from), here = partsNow(receiver, to);
    for (const part of LINKED_PARTS) {
      const a = now[part], b = here[part];
      if (a === undefined || b === undefined) continue;
      const kind = partNews(giver.link.size, given?.parts[part], a, agreed?.parts[part], b);
      if (kind && part === 'madeOf') {
        // Words made into pixels over there: the layer is another one now, and there is no more to compare.
        news.push(goneFrom(giver, receiver, key, to), { kind: 'new', key, from });
        break;
      }
      // Nobody can see how the layers are grouped, so that is not asked about: each keeps its own.
      if (kind && !(kind === 'both' && part === 'group')) news.push({ kind, key, part, from, to });
    }
  }
  for (const [key, to] of mine) {
    const agreed = receiver.link.layers[key], given = giver.link.layers[key];
    if (his.has(key) || agreed?.alone || given?.alone) continue;
    if (given ? !(given.gone && given.by === receiver.link.size) : agreed?.by === giver.link.size) news.push(goneFrom(giver, receiver, key, to));
  }
  return news;
}

/** Whether two sizes have the same in these parts of a layer, or in all that can be seen of it. */
export function isSameIn(a: SizeInHand, b: SizeInHand, key: string, parts: ReadonlySet<LinkedPart> | null): boolean {
  const valuesIn = (size: SizeInHand) => {
    const layer = byKey(size).get(key), now = layer && partsNow(size, layer), marks = size.link.layers[key]?.parts;
    return now && LINKED_PARTS.map((part) => ((parts ? parts.has(part) : part !== 'group') && now[part] !== undefined ? valueHere(marks?.[part], now[part]) : '')).join();
  };
  return valuesIn(a) === valuesIn(b);
}

/**
 * What `giver` has of one layer, whoever else changed it: a person chose its version for all sizes. `parts` is null for the
 * whole layer; it comes back where it was only gone along with another size, or with `tookOut` where that one took it out.
 */
export function newsChosen(giver: SizeInHand, receiver: SizeInHand, key: string, parts: ReadonlySet<LinkedPart> | null, tookOut: boolean): SizeNews[] {
  const from = byKey(giver).get(key), to = byKey(receiver).get(key), agreed = receiver.link.layers[key];
  if (!to) return from && !parts && (tookOut || (agreed?.gone && !agreed.alone)) ? [{ kind: 'new', key, from }] : [];
  if (from && !parts && writtenParts(from).madeOf !== writtenParts(to).madeOf) return [{ kind: 'gone', key, to }, { kind: 'new', key, from }];
  return newsFor(giver, receiver).flatMap((item): SizeNews[] => (item.key === key && 'part' in item && (!parts || parts.has(item.part)) ? [{ ...item, kind: 'part' }] : []));
}

function agreedOn(size: string, his: AgreedPart | undefined, hisNow: string, before: AgreedPart | undefined, own: string, ownWay = false): AgreedPart {
  const theirs = held(his, hisNow);
  const seen = [...new Set([...before?.seen ?? [], ...(before ? [before.version] : []), ...theirs.seen])].filter((version) => version !== theirs.version).slice(-MOST_SEEN);
  return { own, version: theirs.version, by: size, ...(seen.length > 0 ? { seen } : {}), ...(ownWay ? { ownWay: true as const } : {}) };
}

/** What is written down about a layer that is the giver's in everything. */
export function agreedInAll(giver: SizeInHand, from: Layer, receiver: SizeInHand, to: Layer): AgreedLayer {
  const now = partsNow(giver, from), here = partsNow(receiver, to), given = giver.link.layers[layerKey(giver.link, from.id)];
  return { by: giver.link.size, parts: Object.fromEntries(LINKED_PARTS.flatMap((part) => {
    const his = now[part], own = here[part];
    return his === undefined || own === undefined ? [] : [[part, agreedOn(giver.link.size, given?.parts[part], his, undefined, own)] as const];
  })) };
}

/**
 * The link of a size that has taken the news. `kept` was asked about and stays as it is here. What else a person had
 * changed here is still news for the others; left standing until the next update, it is taken to be meant for here only.
 * `isUpdate` is false for what comes from a further size in the same press.
 */
export function linkWithNews(giver: SizeInHand, before: SizeInHand, after: SizeInHand, news: readonly SizeNews[], kept: readonly SizeNews[] = [], isUpdate = true): SizeLink {
  const { link } = after, his = byKey(giver), was = byKey(before), here = byKey(after), layers: Record<string, AgreedLayer> = { ...before.link.layers };
  const named = (items: readonly SizeNews[], kind: SizeNews['kind']) => new Set(items.flatMap((item) => (item.kind === kind ? [item.kind === 'part' || item.kind === 'both' ? item.key + '/' + item.part : item.key] : [])));
  const taken = named(news, 'part'), fresh = named(news, 'new'), left = named(kept, 'both');
  for (const key of named(news, 'gone')) layers[key] = { by: giver.link.size, parts: layers[key]?.parts ?? {}, gone: true };
  for (const key of named(kept, 'gone')) layers[key] = { by: link.size, parts: {}, alone: true };
  for (const [key, layer] of here) {
    const from = his.get(key), agreed = layers[key], old = was.get(key);
    if (agreed?.alone) continue;
    if (from && fresh.has(key)) { layers[key] = agreedInAll(giver, from, after, layer); continue; }
    if (!old || !from) {
      if (!isUpdate) continue;
      else if (!agreed || agreed.gone) layers[key] = { by: link.size, parts: {}, passed: true };
      else if (agreed.passed) layers[key] = { by: link.size, parts: {}, alone: true };
      continue;
    }
    const theirs = partsNow(giver, from), now = partsNow(after, layer), earlier = partsNow(before, old), given = giver.link.layers[key]?.parts ?? {}, marks = agreed?.parts ?? {};
    layers[key] = { by: agreed?.by ?? giver.link.size, parts: Object.fromEntries(LINKED_PARTS.flatMap((part) => {
      const own = now[part], mine = earlier[part], mark = marks[part], hers = theirs[part], name = key + '/' + part;
      if (own === undefined || mine === undefined) return [];
      if (hers !== undefined && (taken.has(name) || left.has(name) || ((mark || given[part]) && isSame(held(given[part], hers), held(mark, mine))))) {
        return [[part, agreedOn(giver.link.size, given[part], hers, mark, own, left.has(name))] as const];
      }
      if (!mark) return [];
      // Words set smaller to fit change a little in what goes by the size of the type; that is not a person's doing.
      if (mine === mark.own) return [[part, { ...mark, own }] as const];
      if (!isUpdate) return [[part, mark] as const];
      return [[part, mark.passed === mine ? { own, version: mark.version, by: mark.by, ...(mark.seen ? { seen: mark.seen } : {}), ownWay: true as const } : { ...mark, passed: own }] as const];
    })) };
  }
  for (const [key, agreed] of Object.entries(layers)) {
    if (!isUpdate || here.has(key) || agreed.gone || agreed.alone || fresh.has(key)) continue;
    layers[key] = agreed.passed ? { by: link.size, parts: {}, gone: true, alone: true } : { ...agreed, passed: true };
  }
  return { ...link, layers };
}

/**
 * The link of a size that gives: what a person made of it is written down as the version it gives, so that changing it
 * back later is news again. `chosen` names the parts whose version a person picked here for all sizes: only those are
 * written then, each as another turn, whether it was kept to this size or is one the others had long ago.
 */
export function linkHavingGiven(size: SizeInHand, chosen?: (key: string, part: LinkedPart) => boolean): SizeLink {
  const { link } = size, here = byKey(size), layers: Record<string, AgreedLayer> = { ...link.layers };
  for (const [key, layer] of here) {
    const agreed = layers[key];
    if (agreed?.alone) continue;
    const now = partsNow(size, layer);
    if (chosen && !LINKED_PARTS.some((part) => now[part] !== undefined && chosen(key, part))) continue;
    layers[key] = { by: agreed && !agreed.gone ? agreed.by : link.size, parts: Object.fromEntries(LINKED_PARTS.flatMap((part) => {
      const mark = agreed?.parts[part], own = now[part];
      if (own === undefined) return [];
      if (chosen ? !chosen(key, part) : mark?.own === own) return mark ? [[part, mark] as const] : [];
      if (!chosen && mark?.ownWay) return [[part, { ...mark, own }] as const];
      const { seen, version } = mark && chosen ? again(mark, own) : held(mark, own);
      return [[part, { own, version, by: link.size, ...(seen.length > 0 ? { seen: seen.slice(-MOST_SEEN) } : {}) }] as const];
    })) };
  }
  for (const [key, agreed] of Object.entries(layers)) if (!chosen && !here.has(key) && !agreed.alone && !agreed.gone) layers[key] = { by: link.size, parts: agreed.parts, gone: true };
  return { ...link, layers };
}

/** The link of a picture that sizes are made from, its first or the one it has. */
export const linkToGive = (document: Document, pixels: SizeInHand['pixels'], ids: { readonly family: string; readonly size: string }): SizeLink =>
  linkHavingGiven({ document, link: document.sizeLink ?? { ...ids, fit: 'cover', keys: {}, layers: {} }, pixels });

/** How many pixels a layer has to be read for: a picture that is its own, and a mask. */
export const pixelCount = (layer: Layer): number => { const { h, w } = layerSourceSize(layer); return w * h * (hasOwnPicture(layer) ? 1 : 0) + (layer.hasMask ? w * h : 0); };
