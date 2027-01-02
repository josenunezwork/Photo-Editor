/** Changes to one layer record. Only the part that changes is written anew, by ag-psd in a small file of its own; all else stays the bytes it was. */
import { parseEngineData, serializeEngineData } from 'ag-psd/dist/engineData';
import { getLayerMaskImageData, getLayerRealMaskImageData, initializeCanvas, writePsdUint8Array, type Layer as PsdLayer, type PixelData, type Psd } from 'ag-psd';

import { readLayerPixels, readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { isReadWhereItLies, joinPsd, LAYER_PARTS, splitPsd, withWholePicture, type Block, type Channel, type LayerRecord, type PsdParts } from './container';
import { colorText, readColor, resize, type Picture } from './pictures';
import { rasterizeVectorShape } from './vectorShape';

initializeCanvas(() => { throw new Error('No canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData);

const latin = new TextDecoder('latin1'), utf16 = new TextDecoder('utf-16be');
const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** The places of `letters` in `data`. */
function placesOf(data: Uint8Array, letters: string): number[] {
  const text = latin.decode(data), places: number[] = [];
  for (let at = text.indexOf(letters); at >= 0; at = text.indexOf(letters, at + 1)) places.push(at);
  return places;
}

// ── Reading and making through ag-psd ──

/**
 * The pixels of a layer that a program laid, as they are. Most pictures are drawn and never saved as layers, so they are packed the way
 * Photoshop has them only when somebody asks for that, or when all that wait take too much room.
 */
class PlainPixels {
  private static waiting: PlainPixels[] = [];
  private packed: readonly Channel[] | null = null;
  private data: Uint8ClampedArray<ArrayBuffer> | null;
  private readonly file: Pick<PsdParts, 'version' | 'width' | 'height'>;
  private readonly size: { readonly width: number; readonly height: number };
  constructor({ height, version, width }: PsdParts, picture: Picture) {
    this.file = { version, width, height };
    this.size = { width: picture.width, height: picture.height };
    // A program may go on painting in its own picture.
    this.data = picture.data.slice();
    PlainPixels.waiting.push(this);
    let held = 0;
    for (const one of [...PlainPixels.waiting].reverse()) if ((held += one.data?.length ?? 0) > MOST_PLAIN && one !== this) one.pack();
  }
  /** Instead of `made`, the ones of a small picture. */
  channels(made: readonly Channel[]): Channel[] {
    const channels = made.map(({ id }, n): Channel => { const its = (): Uint8Array => this.pack()[n]!.data; return { id, get data() { return its(); } }; });
    for (const one of channels) if (one.id >= -1) plainPixelsOf.set(one, this);
    return channels;
  }
  plain({ height, width }: { readonly width: number; readonly height: number }): Uint8ClampedArray<ArrayBuffer> | null { return width === this.size.width && height === this.size.height ? this.data : null; }
  private pack(): readonly Channel[] {
    if (!this.packed) {
      this.packed = makeParts(this.file, { children: [{ name: 'x', ...plainPixels({ ...this.size, left: 0, top: 0, data: this.data! }) }] }).records[0]!.channels;
      this.data = null;
      PlainPixels.waiting = PlainPixels.waiting.filter((one) => one !== this);
    }
    return this.packed;
  }
}
/** Bytes of plain pixels of all layers together: on a Mac with 8 GB a program has 2. */
const MOST_PLAIN = 384 * 1024 * 1024;
const plainPixelsOf = new WeakMap<Channel, PlainPixels>();
/** The plain pixels of a record, when all of its own channels are still those of one laid picture. */
function plainOf({ channels, rect }: LayerRecord): Uint8ClampedArray<ArrayBuffer> | null {
  const own = channels.filter(({ id }) => id >= -1), all = own[0] && plainPixelsOf.get(own[0]);
  return all && own.length === 4 && own.every((one) => plainPixelsOf.get(one) === all) ? all.plain({ width: rect.right - rect.left, height: rect.bottom - rect.top }) : null;
}

/** What ag-psd reads from these records alone. The last one is the layer; a group has its end mark before it. */
export function readFacts(file: PsdParts, records: readonly LayerRecord[], withPixels = false): PsdLayer {
  const known = records.map((record) => ({ ...record, blocks: record.blocks.filter(({ key }) => LAYER_PARTS.has(key)) })), alone = joinPsd({
    ...file, resources: [], blocks: file.blocks.filter(({ key }) => key === file.layersIn), globalMask: new Uint8Array(),
    records: withPixels ? known : known.map((record) => ({ ...record, channels: [] })), picture: new Uint8Array(2),
  });
  const { children } = readPhotoshopFile(alone, { useRawData: true, skipCompositeImageData: true, skipThumbnail: true });
  const found = children?.[0];
  if (!found) throw new Error('This layer cannot be read.');
  return found;
}
const to8 = (pixels: PixelData): Uint8ClampedArray<ArrayBuffer> => (pixels.data instanceof Uint16Array ? Uint8ClampedArray.from(pixels.data, (value) => value / 257)
  : pixels.data instanceof Float32Array ? Uint8ClampedArray.from(pixels.data, (value) => value * 255) : new Uint8ClampedArray(pixels.data));

/**
 * Stored pixels that were unpacked, by the channels they were packed in: those are never changed in place, and a layer that is only moved, hidden or
 * renamed keeps them. A layer nobody touched is drawn again for every row of a list, and unpacking it took most of that. The oldest go when
 * together they take too much room; one that is larger than half of it is unpacked each time, as before.
 */
const unpacked = new WeakMap<readonly Channel[], { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }>(), waiting: { readonly channels: WeakRef<readonly Channel[]>; readonly bytes: number }[] = [];
const MOST_UNPACKED = 256 * 1024 * 1024;
let unpackedBytes = 0;

/** The pixels of a stored layer. In a file with 8-bit RGB colors its channels are handed over where they lie, and no small file is made around a copy of them. */
function storedPixels(file: PsdParts, record: LayerRecord): PixelData | undefined {
  const channels = file.depth === 8 && file.mode === 3 ? record.channels.map(({ data, id }) => ({ id, compression: data.length > 2 ? data[0]! << 8 | data[1]! : -1, data: data.subarray(2) })) : [];
  // An empty channel, and one whose packing nobody knows, is left to the reader of whole files: it knows some ways to mend them.
  if (!channels.length || !isReadWhereItLies(record.rect.right - record.rect.left, record.rect.bottom - record.rect.top) || channels.some(({ compression }) => compression < 0 || compression > 3)) return readLayerPixels(readFacts(file, [record], true));
  return readLayerPixels({ ...record.rect, rawData: { colorMode: 3, bitsPerChannel: 8, large: file.version === 2, channels: channels.filter(({ id }) => id >= -1) } });
}

/** `isOnlyRead`: nobody writes into it, so what is there already is not copied. */
export function readPixels(file: PsdParts, record: LayerRecord, isOnlyRead = false): Picture | null {
  const { bottom, left, right, top } = record.rect;
  if (right <= left || bottom <= top) return null;
  const plain = plainOf(record);
  if (plain) return { width: right - left, height: bottom - top, left, top, data: isOnlyRead ? plain : plain.slice() };
  let kept = unpacked.get(record.channels);
  if (!kept) {
    const pixels = storedPixels(file, record);
    if (!pixels) return null;
    // Fresh from the file, and nobody else holds them: a copy of a large layer is hundreds of megabytes.
    kept = { width: pixels.width, height: pixels.height, data: pixels.data instanceof Uint8ClampedArray ? pixels.data as Uint8ClampedArray<ArrayBuffer> : to8(pixels) };
    if (kept.data.length > MOST_UNPACKED / 2) return { ...kept, left, top };
    unpacked.set(record.channels, kept);
    waiting.push({ channels: new WeakRef(record.channels), bytes: kept.data.length });
    for (unpackedBytes += kept.data.length; unpackedBytes > MOST_UNPACKED;) { const { bytes, channels } = waiting.shift()!, old = channels.deref(); if (old) unpacked.delete(old); unpackedBytes -= bytes; }
  }
  return { width: kept.width, height: kept.height, left, top, data: isOnlyRead ? kept.data : kept.data.slice() };
}

/** The mask picture with its place, and what counts outside it. */
export function readMask(file: PsdParts, records: readonly LayerRecord[]): { picture: Picture | null; outside: number } | null {
  if (records.at(-1)!.mask.length < 18) return null;
  const facts = readFacts(file, records, true), mask = facts.mask ?? facts.realMask;
  if (!mask) return null;
  const pixels = getLayerMaskImageData(facts), density = mask.userMaskDensity ?? 1, outside = 255 - density * (255 - (mask.defaultColor ?? 0));
  if (!pixels) return { picture: null, outside };
  const data = to8(pixels);
  if (density < 1) for (let at = 0; at < data.length; at += 4) data[at] = data[at + 1] = data[at + 2] = 255 - density * (255 - data[at]!);
  return { picture: { width: pixels.width, height: pixels.height, left: mask.left ?? 0, top: mask.top ?? 0, data }, outside };
}

const plainPixels = (picture: Picture) => ({ left: picture.left, top: picture.top, right: picture.left + picture.width, bottom: picture.top + picture.height, imageData: { width: picture.width, height: picture.height, data: picture.data } });

/** A whole small file by ag-psd, cut into its parts. */
export function makeParts(file: Pick<PsdParts, 'version' | 'width' | 'height'>, content: Partial<Psd>): PsdParts {
  const { height, version, width } = file, data = new Uint8ClampedArray(4);
  const psd: Psd = { width, height, ...content };
  if (!psd.imageData) { psd.width = 1; psd.height = 1; psd.imageData = { width: 1, height: 1, data }; }
  return withWholePicture(splitPsd(writePsdUint8Array(psd, { noBackground: true, generateThumbnail: false, psb: version === 2 })), psd.imageData.data);
}
export function makeRecords(file: PsdParts, layer: PsdLayer, picture?: Picture): LayerRecord[] {
  if (picture && picture.data.length > 4) {
    const made = makeRecords(file, layer, { width: 1, height: 1, left: 0, top: 0, data: new Uint8ClampedArray(4) }), left = picture.left | 0, top = picture.top | 0;
    return made.map((record, n) => (n < made.length - 1 ? record : { ...record, rect: { left, top, right: left + picture.width, bottom: top + picture.height }, channels: new PlainPixels(file, picture).channels(record.channels) }));
  }
  return [...makeParts(file, { children: [{ ...layer, ...(picture ? plainPixels(picture) : {}) }] }).records];
}
const makeRecord = (file: PsdParts, layer: PsdLayer, picture?: Picture): LayerRecord => makeRecords(file, layer, picture).at(-1)!;

// ── Changes ──

/** `made` takes the place of the blocks with these keys; without any, they go. */
function withBlocks(record: LayerRecord, keys: readonly string[], made: readonly Block[]): LayerRecord {
  const first = record.blocks.findIndex(({ key }) => keys.includes(key)), at = first < 0 ? record.blocks.length : first;
  const stay = (block: Block): boolean => !keys.includes(block.key);
  return { ...record, blocks: [...record.blocks.slice(0, at).filter(stay), ...made.filter(({ key }) => keys.includes(key)), ...record.blocks.slice(at).filter(stay)] };
}
const withMade = (file: PsdParts, record: LayerRecord, keys: readonly string[], layer: PsdLayer): LayerRecord => withBlocks(record, keys, makeRecord(file, layer).blocks);

export const withName = (file: PsdParts, record: LayerRecord, name: string): LayerRecord => ({ ...withMade(file, record, ['luni'], { name }), name: makeRecord(file, { name }).name });
export const withId = (file: PsdParts, record: LayerRecord, id: number): LayerRecord => withMade(file, record, ['lyid'], { id });
export const withLabel = (file: PsdParts, record: LayerRecord, layerColor: PsdLayer['layerColor']): LayerRecord => withMade(file, record, ['lclr'], { layerColor });
export const withFillOpacity = (file: PsdParts, record: LayerRecord, fillOpacity: number): LayerRecord => withMade(file, record, ['iOpa'], { fillOpacity });
const EFFECT_BLOCKS = ['lfx2', 'lrFX', 'lmfx', 'lfxs'];
export const withEffects = (file: PsdParts, record: LayerRecord, effects: PsdLayer['effects'] | null): LayerRecord =>
  (effects ? withMade(file, record, EFFECT_BLOCKS, { effects }) : withBlocks(record, EFFECT_BLOCKS, []));
/** Whether writing these effects, as they were read, gives the bytes that are there: if not, something in them was not understood. */
export function canWriteEffects(file: PsdParts, record: LayerRecord, effects: NonNullable<PsdLayer['effects']>): boolean {
  const made = makeRecord(file, { effects }).blocks;
  return record.blocks.filter(({ key }) => EFFECT_BLOCKS.includes(key)).every(({ data, key }) => {
    const again = made.find((block) => block.key === key)?.data;
    return again?.length === data.length && again.every((byte, at) => byte === data[at]);
  });
}
export function withBlendMode(file: PsdParts, record: LayerRecord, blendMode: PsdLayer['blendMode']): LayerRecord {
  const made = makeRecord(file, { blendMode }).blend;
  // A group keeps its mode a second time in its own mark.
  return { ...record, blend: made, blocks: record.blocks.map((block) => {
    if ((block.key !== 'lsct' && block.key !== 'lsdk') || block.data.length < 12) return block;
    const data = block.data.slice();
    data.set(Uint8Array.from(made, (letter) => letter.charCodeAt(0)), 8);
    return { ...block, data };
  }) };
}

const isMaskChannel = (id: number): boolean => id < -1;
const PICTURE_ONLY = ['TySh', 'tySh', 'SoLd', 'SoLE', 'PlLd', 'plLd', 'SoCo', 'GdFl', 'PtFl', 'vscg', 'vstk', 'vmsk', 'vsms', 'vogk', 'vowv'];
export function withPixels(file: PsdParts, record: LayerRecord, picture: Picture, turnsIntoPicture: boolean): LayerRecord {
  const made = makeRecord(file, { name: 'x' }, picture);
  return { ...(turnsIntoPicture ? withBlocks(record, PICTURE_ONLY, []) : record), rect: made.rect, flags: turnsIntoPicture ? record.flags & ~0x10 : record.flags, channels: [...made.channels.filter(({ id }) => !isMaskChannel(id)), ...record.channels.filter(({ id }) => isMaskChannel(id))] };
}
const PLACED = ['SoLd', 'SoLE', 'PlLd', 'plLd'];
/** Its number for the file inside a smart object, written in one byte a letter or in two. Both are of one length. */
export function pointedAt(record: LayerRecord, from: string, to: string): LayerRecord {
  const wide = (text: string): string => [...text].map((letter) => `\0${letter}`).join('');
  return { ...record, blocks: record.blocks.map((block) => {
    if (!PLACED.includes(block.key)) return block;
    const data = block.data.slice();
    for (const [old, now] of [[wide(from), wide(to)], [from, to]] as const) for (const at of placesOf(data, old)) data.set(Uint8Array.from(now, (letter) => letter.charCodeAt(0)), at);
    return { ...block, data };
  }) };
}
export function withMask(file: PsdParts, record: LayerRecord, mask: Picture | null, options: { readonly defaultColor?: number; readonly flags?: number } = {}): LayerRecord {
  const channels = record.channels.filter(({ id }) => !isMaskChannel(id));
  if (!mask) return { ...record, mask: new Uint8Array(), channels };
  const defaultColor = options.defaultColor ?? 0;
  const made = makeRecord(file, { name: 'x', mask: { ...plainPixels(mask), defaultColor } });
  const header = made.mask.slice();
  if (options.flags !== undefined && header.length >= 18) header[17] = options.flags;
  return { ...record, mask: header, channels: [...channels, ...made.channels.filter(({ id }) => isMaskChannel(id))] };
}
export function withMaskOff(record: LayerRecord, isOff: boolean): LayerRecord {
  const mask = record.mask.slice();
  mask[17] = isOff ? mask[17]! | 2 : mask[17]! & ~2;
  return { ...record, mask };
}

/** Alpha channel of a picture turned into a grayscale mask image (white = opaque, black = clear). */
function alphaMaskPicture(picture: Picture): Picture {
  const data = new Uint8ClampedArray(picture.data.length);
  for (let at = 0; at < data.length; at += 4) {
    const a = picture.data[at + 3]!;
    data[at] = data[at + 1] = data[at + 2] = a;
    data[at + 3] = 255;
  }
  return { ...picture, data };
}

const SCALED_EFFECT_KEYS = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'stroke'] as const;
const SCALED_UNITS = ['size', 'distance', 'soften'] as const;
const SCALED_MAX: Readonly<Record<(typeof SCALED_UNITS)[number], number>> = { size: 250, distance: 30_000, soften: 16 };

function scaledEffects(effects: NonNullable<PsdLayer['effects']>, by: number): NonNullable<PsdLayer['effects']> {
  const scaleOne = (effect: Record<string, unknown>): Record<string, unknown> => {
    const next = { ...effect };
    for (const field of SCALED_UNITS) {
      const value = next[field] as { units?: string; value?: number } | undefined;
      if (value && value.units === 'Pixels' && typeof value.value === 'number') {
        next[field] = { ...value, value: Math.min(SCALED_MAX[field], Math.round(value.value * by * 100) / 100) };
      }
    }
    return next;
  };
  const out: Record<string, unknown> = { ...effects };
  for (const key of SCALED_EFFECT_KEYS) {
    const value = out[key];
    if (Array.isArray(value)) out[key] = value.map((one) => (typeof one === 'object' && one !== null ? scaleOne(one as Record<string, unknown>) : one));
    else if (typeof value === 'object' && value !== null) out[key] = scaleOne(value as Record<string, unknown>);
  }
  return out as NonNullable<PsdLayer['effects']>;
}

type PsdMask = NonNullable<PsdLayer['mask']>;

function maskObject(meta: PsdMask, picture: Picture | null): PsdMask {
  const { imageData: _old, ...rest } = meta;
  if (!picture) return { ...rest, left: 0, top: 0, right: 0, bottom: 0 };
  return { ...rest, ...plainPixels(picture) };
}

function withMasks(file: PsdParts, record: LayerRecord, mask?: PsdMask, realMask?: PsdMask): LayerRecord {
  const channels = record.channels.filter(({ id }) => !isMaskChannel(id));
  if (!mask && !realMask) return { ...record, mask: new Uint8Array(), channels };
  const made = makeRecord(file, { name: 'x', ...(mask ? { mask } : {}), ...(realMask ? { realMask } : {}) });
  return { ...record, mask: made.mask, channels: [...channels, ...made.channels.filter(({ id }) => isMaskChannel(id))] };
}

/** Re-encodes every mask channel (-2 raster and -3 realMask) when crossing file version or color depth. */
export function reencodeMasks(fromFile: PsdParts, toFile: PsdParts, sourceRecord: LayerRecord, targetRecord: LayerRecord, isGroup: boolean): LayerRecord {
  if (sourceRecord.mask.length < 18) return targetRecord;
  const maskSource = isGroup ? { ...sourceRecord, blocks: sourceRecord.blocks.filter(({ key }) => key !== 'lsct' && key !== 'lsdk') } : sourceRecord;
  const facts = readFacts(fromFile, [maskSource], true);
  const toPic = (meta: PsdMask | undefined, pixels: PixelData | undefined): Picture | null => (
    meta && pixels && pixels.width > 0 && pixels.height > 0
      ? { width: pixels.width, height: pixels.height, left: meta.left ?? 0, top: meta.top ?? 0, data: to8(pixels) }
      : null
  );
  const nextMask = facts.mask ? maskObject(facts.mask, toPic(facts.mask, getLayerMaskImageData(facts))) : undefined;
  const nextRealMask = facts.realMask ? maskObject(facts.realMask, toPic(facts.realMask, getLayerRealMaskImageData(facts))) : undefined;
  if (!nextMask && !nextRealMask) return { ...targetRecord, mask: sourceRecord.mask.slice() };
  return withMasks(toFile, targetRecord, nextMask, nextRealMask);
}

/** Adds a rectangular vector mask matching `(0, 0, width, height)` in `file`'s canvas coordinates. */
export function withRectVectorMask(file: PsdParts, record: LayerRecord, width: number, height: number): LayerRecord {
  const rx = width / Math.max(1, file.width), ry = height / Math.max(1, file.height);
  const corner = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
  const vectorMask = { paths: [{ open: false, fillRule: 'non-zero' as const, operation: 'combine' as const, knots: [corner(0, 0), corner(rx, 0), corner(rx, ry), corner(0, ry)] }] };
  return withMade(file, record, ['vmsk', 'vsms'], { vectorMask });
}

/** Scales every mask on a record (both -2 and -3 realMask) by `shift`, preserving flags, defaultColor and metadata. */
function withScaledMask(file: PsdParts, record: LayerRecord, target: LayerRecord, shift: Shift & { readonly by: number }, isGroup: boolean, sharp?: Picture | null): LayerRecord {
  if (record.mask.length < 18) return target;
  // A group record cannot be read by readFacts without its end mark; scale its mask via a minimal non-group copy.
  const maskSource = isGroup ? { ...record, blocks: record.blocks.filter(({ key }) => key !== 'lsct' && key !== 'lsdk') } : record;
  const facts = readFacts(file, [maskSource], true);
  const scaleOne = (meta: PsdMask, rawImg: PixelData | undefined): PsdMask => {
    const scaledMeta: PsdMask = {
      ...meta,
      ...(meta.userMaskFeather !== undefined ? { userMaskFeather: Math.round(meta.userMaskFeather * shift.by * 100) / 100 } : {}),
      ...(meta.vectorMaskFeather !== undefined ? { vectorMaskFeather: Math.round(meta.vectorMaskFeather * shift.by * 100) / 100 } : {}),
    };
    if (meta.fromVectorData && sharp) return maskObject(scaledMeta, alphaMaskPicture(sharp));
    if (!rawImg || rawImg.width <= 0 || rawImg.height <= 0) return maskObject(scaledMeta, null);
    const pic: Picture = { width: rawImg.width, height: rawImg.height, left: meta.left ?? 0, top: meta.top ?? 0, data: to8(rawImg) };
    const resized = resize(pic, { width: Math.max(1, Math.round(pic.width * shift.by)), height: Math.max(1, Math.round(pic.height * shift.by)), fit: 'stretch' });
    return maskObject(scaledMeta, { ...resized, left: Math.round(pic.left * shift.by + shift.x), top: Math.round(pic.top * shift.by + shift.y) });
  };
  const nextMask = facts.mask ? scaleOne(facts.mask, getLayerMaskImageData(facts)) : undefined;
  const nextRealMask = facts.realMask ? scaleOne(facts.realMask, getLayerRealMaskImageData(facts)) : undefined;
  if (!nextMask && !nextRealMask) return { ...target, mask: record.mask.slice() };
  return withMasks(file, target, nextMask, nextRealMask);
}

// ── Place ──

/** Every place becomes `place * by + x` (or y); `by` is 1 when nothing gets another size. */
export interface Shift { readonly x: number; readonly y: number; readonly by?: number; /** The canvas before and after. */ readonly from: { width: number; height: number }; readonly to: { width: number; height: number } }

/** Knots of a path are shares of the canvas, as numbers with 24 bits after the point; y comes before x. */
export function shiftPath(data: Uint8Array, start: number, { by = 1, from, to, x, y }: Shift): Uint8Array {
  const out = data.slice(), view = viewOf(out);
  for (let at = start; at + 26 <= out.length; at += 26) if ([1, 2, 4, 5].includes(view.getUint16(at))) for (let point = at + 2; point < at + 26; point += 8) {
    view.setInt32(point, Math.round((view.getInt32(point) * from.height * by + y * 2 ** 24) / to.height));
    view.setInt32(point + 4, Math.round((view.getInt32(point + 4) * from.width * by + x * 2 ** 24) / to.width));
  }
  return out;
}
function placeAt(view: DataView, at: number, plus: number, by = 1): void { view.setFloat64(at, view.getFloat64(at) * by + plus); }
function shiftBlock(block: Block, shift: Shift): Block {
  const { key } = block;
  if (key === 'vmsk' || key === 'vsms') return { ...block, data: shiftPath(block.data, 8, shift) };
  if (!['TySh', 'fxrp', 'SoLd', 'SoLE', 'PlLd', 'plLd', 'vogk'].includes(key)) return block;
  const data = block.data.slice(), view = viewOf(data);
  if (key === 'TySh') { for (const at of [2, 10, 18, 26]) placeAt(view, at, 0, shift.by); placeAt(view, 34, shift.x, shift.by); placeAt(view, 42, shift.y, shift.by); }
  else if (key === 'fxrp') { placeAt(view, 0, shift.x, shift.by); placeAt(view, 8, shift.y, shift.by); }
  else if (key === 'PlLd' || key === 'plLd') { const at = 8 + data[8]! + 1 + 16; for (let corner = 0; corner < 8; corner += 1) placeAt(view, at + corner * 8, corner % 2 ? shift.y : shift.x, shift.by); }
  else if (key === 'vogk') {
    for (const [name, by] of [['LeftUntF#Pxl', shift.x], ['RghtUntF#Pxl', shift.x], ['Top UntF#Pxl', shift.y], ['BtomUntF#Pxl', shift.y], ['Hrzndoub', shift.x], ['Vrtcdoub', shift.y]] as const) for (const at of placesOf(data, name)) placeAt(view, at + name.length, by);
  } else for (const name of ['TrnfVlLs', 'nonAffineTransformVlLs']) for (const at of placesOf(data, name)) for (let corner = 0; corner < 8; corner += 1) placeAt(view, at + name.length + 4 + corner * 12 + 4, corner % 2 ? shift.y : shift.x, shift.by);
  return { ...block, data };
}
export function shifted(record: LayerRecord, shift: Shift, name: string): LayerRecord {
  if (record.blocks.some(({ data, key }) => key === 'artb' || key === 'artd' || ((key === 'SoLd' || key === 'SoLE') && placesOf(data, 'filterFX').length))) throw new Error(`“${name}” is an artboard or a smart object with filters. This kit cannot move it without damage: move the other layers, or do this one in Photoshop.`);
  const { rect } = record, isEmpty = rect.right <= rect.left && rect.bottom <= rect.top, mask = record.mask.slice(), view = viewOf(mask);
  for (const at of mask.length >= 36 ? [0, 20] : mask.length ? [0] : []) {
    const edges = [0, 4, 8, 12].map((edge) => view.getInt32(at + edge));
    if (edges.some((edge) => edge !== 0)) edges.forEach((edge, index) => { view.setInt32(at + index * 4, edge + (index % 2 ? shift.x : shift.y)); });
  }
  return { ...record, rect: isEmpty ? rect : { left: rect.left + shift.x, right: rect.right + shift.x, top: rect.top + shift.y, bottom: rect.bottom + shift.y }, mask, blocks: record.blocks.map((block) => shiftBlock(block, shift)) };
}

/** Another size, in its own shape: words, paths and smart objects keep what they are, and the stored picture is made anew. */
export function scaled(file: PsdParts, record: LayerRecord, shift: Shift & { readonly by: number }, name: string): LayerRecord {
  const isGroup = record.blocks.some(({ key }) => key === 'lsct' || key === 'lsdk');
  const { rect } = record;
  // What Photoshop knows of a drawn rectangle or circle does not grow with it; without it the shape is a plain path.
  let moved: LayerRecord = { ...shifted({ ...record, blocks: record.blocks.filter(({ key }) => key !== 'vogk') }, shift, name), rect };
  const hasEffects = moved.blocks.some(({ key }) => EFFECT_BLOCKS.includes(key));
  if (isGroup) {
    if (hasEffects && shift.by !== 1) {
      const nonGroup = { ...moved, blocks: moved.blocks.filter(({ key }) => key !== 'lsct' && key !== 'lsdk') };
      const groupFacts = readFacts(file, [nonGroup]);
      if (groupFacts.effects && canWriteEffects(file, moved, groupFacts.effects)) {
        moved = withEffects(file, moved, scaledEffects(groupFacts.effects, shift.by));
      }
    }
    return withScaledMask(file, record, moved, shift, true);
  }

  const hasVector = moved.blocks.some(({ key }) => key === 'vmsk' || key === 'vsms');
  const facts = hasVector || (hasEffects && shift.by !== 1) ? readFacts(file, [moved]) : null;
  if (facts?.effects && shift.by !== 1 && canWriteEffects(file, moved, facts.effects)) {
    moved = withEffects(file, moved, scaledEffects(facts.effects, shift.by));
  }
  const sharp = facts && hasVector ? rasterizeVectorShape(facts) : null;
  if (sharp) {
    let next: LayerRecord = { ...withPixels(file, moved, sharp, false), flags: record.flags };
    if (record.mask.length >= 18) next = withScaledMask(file, record, next, shift, false, sharp);
    return next;
  }

  const picture = readPixels(file, record);
  let next = moved;
  if (picture?.data.length) {
    const small = resize(picture, { width: Math.max(1, Math.round(picture.width * shift.by)), height: Math.max(1, Math.round(picture.height * shift.by)), fit: 'stretch' });
    next = { ...withPixels(file, next, { ...small, left: Math.round(rect.left * shift.by + shift.x), top: Math.round(rect.top * shift.by + shift.y) }, false), flags: record.flags };
  }
  return withScaledMask(file, record, next, shift, false);
}

// ── Words ──

interface Runs { RunArray: unknown[]; RunLengthArray: number[] }
interface Engine { EngineDict: { Editor: { Text: string }; StyleRun: Runs; ParagraphRun: Runs } }
const ENGINE_MARK = 'EngineDatatdta', WORDS_MARK = 'Txt TEXT';

function textBlock(record: LayerRecord): { block: Block; engineAt: number; wordsAt: number; engine: Engine } {
  const block = record.blocks.find(({ key }) => key === 'TySh');
  if (!block) throw new Error('This layer keeps no words that can be changed.');
  const marks = placesOf(block.data, ENGINE_MARK), words = placesOf(block.data, WORDS_MARK);
  if (marks.length !== 1 || words.length < 1) throw new Error('The words of this layer are stored in a way this kit does not know: change them in Photoshop.');
  const engineAt = marks[0]! + ENGINE_MARK.length, size = viewOf(block.data).getUint32(engineAt);
  return { block, engineAt, wordsAt: words[0]! + WORDS_MARK.length, engine: parseEngineData(block.data.slice(engineAt + 4, engineAt + 4 + size)) as Engine };
}
function withEngine(record: LayerRecord, { block, engine, engineAt, wordsAt }: ReturnType<typeof textBlock>, words?: string): LayerRecord {
  const view = viewOf(block.data), sized = (count: number): Uint8Array => { const out = new Uint8Array(4); viewOf(out).setUint32(0, count); return out; };
  const made = serializeEngineData(engine) as Uint8Array;
  const cuts: { at: number; end: number; put: Uint8Array[] }[] = [{ at: engineAt, end: engineAt + 4 + view.getUint32(engineAt), put: [sized(made.length), made] }];
  if (words !== undefined) {
    const letters = new Uint8Array((words.length + 1) * 2);
    for (let at = 0; at < words.length; at += 1) viewOf(letters).setUint16(at * 2, words.charCodeAt(at));
    cuts.push({ at: wordsAt, end: wordsAt + 4 + view.getUint32(wordsAt) * 2, put: [sized(words.length + 1), letters] });
  }
  const parts: Uint8Array[] = [];
  let from = 0;
  for (const { at, end, put } of cuts.sort((a, b) => a.at - b.at)) { parts.push(block.data.subarray(from, at), ...put); from = end; }
  parts.push(block.data.subarray(from));
  const whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0)), even = whole.length % 2;
  let to = 0;
  for (const part of parts) { whole.set(part, to); to += part.length; }
  return { ...record, blocks: record.blocks.map((old) => (old === block ? { ...block, data: whole, pad: even } : old)) };
}

const inWords = (text: string): string[] => text.match(/\p{L}+|\p{N}+|\s|[^\p{L}\p{N}\s]/gu) ?? [];

/** For each letter of `now` the letter of `old` whose style it takes: a word that stayed its own, a new one that of the word it stands for. */
function styledAfter(old: string, now: string): number[] {
  const before = inWords(old), after = inWords(now), wide = after.length + 1, common = new Uint32Array((before.length + 1) * wide);
  for (let i = before.length - 1; i >= 0; i -= 1) for (let j = after.length - 1; j >= 0; j -= 1) {
    common[i * wide + j] = before[i] === after[j] ? common[(i + 1) * wide + j + 1]! + 1 : Math.max(common[(i + 1) * wide + j]!, common[i * wide + j + 1]!);
  }
  const starts = before.map((_, index) => before.slice(0, index).join('').length), from: number[] = [];
  for (let i = 0, j = 0; i < before.length || j < after.length;) {
    if (i < before.length && before[i] === after[j]) { for (let at = 0; at < after[j]!.length; at += 1) from.push(starts[i]! + at); i += 1; j += 1; continue; }
    const first = i, fresh: string[] = [];
    while ((i < before.length || j < after.length) && !(i < before.length && before[i] === after[j])) {
      if (j >= after.length || (i < before.length && common[(i + 1) * wide + j]! >= common[i * wide + j + 1]!)) i += 1; else { fresh.push(after[j]!); j += 1; }
    }
    fresh.forEach((word, index) => { const like = i > first ? starts[Math.min(first + index, i - 1)]! : from.at(-1) ?? 0; for (let at = 0; at < word.length; at += 1) from.push(like); });
  }
  return from;
}

/** New words with the old styles. `losesStyle`: one of the styles has no words any more. */
export function withWords(record: LayerRecord, text: string): { record: LayerRecord; losesStyle: boolean } {
  const found = textBlock(record), { Editor, ParagraphRun, StyleRun } = found.engine.EngineDict;
  const old = Editor.Text, now = `${text.replaceAll(/\r\n|\n/gu, '\r')}${old.endsWith('\r') ? '\r' : ''}`, from = styledAfter(old, now);
  const spread = ({ RunLengthArray }: Runs): number[] => {
    const before = RunLengthArray.flatMap((count, run) => Array.from({ length: count }, () => run));
    return from.map((at) => before[at] ?? before.at(-1) ?? 0);
  };
  const put = (runs: Runs, starts: readonly number[], of: readonly number[]): void => {
    const sheets = starts.map((at) => runs.RunArray[of[at] ?? 0]);
    runs.RunLengthArray = starts.map((at, index) => (starts[index + 1] ?? now.length) - at);
    runs.RunArray = sheets;
  };
  const countsBefore = [...StyleRun.RunLengthArray], styles = spread(StyleRun), paragraphs = spread(ParagraphRun), all = Array.from({ length: now.length }, (_, at) => at);
  put(StyleRun, all.filter((at) => at === 0 || styles[at] !== styles[at - 1]), styles);
  put(ParagraphRun, all.filter((at) => at === 0 || now[at - 1] === '\r'), paragraphs);
  Editor.Text = now;
  // The end mark has a style too, which nobody sees.
  const shown = new Set(styles.slice(0, -1)), hadShown = new Set(countsBefore.flatMap((count, run) => (count > 0 ? [run] : [])));
  return { record: withEngine(record, found, now.replace(/\r$/u, '')), losesStyle: [...hadShown].some((run) => !shown.has(run)) };
}

/** Fill colors of the words, one per style, through `change`. */
export function withTextColors(record: LayerRecord, change: (color: string) => string): LayerRecord {
  interface Run { StyleSheet?: { StyleSheetData?: { FillColor?: { Values?: number[] } } } }
  const found = textBlock(record), colorOf = (run: Run): string => colorText((run.StyleSheet?.StyleSheetData?.FillColor?.Values ?? [1, 0, 0, 0]).slice(1).map((value) => value * 255));
  found.engine.EngineDict.StyleRun.RunArray = (found.engine.EngineDict.StyleRun.RunArray as Run[]).map((run) => {
    const was = colorOf(run), color = change(was);
    return color === was ? run : { ...run, StyleSheet: { ...run.StyleSheet, StyleSheetData: { ...run.StyleSheet?.StyleSheetData, FillColor: { Type: 1, Values: [1, ...readColor(color).map((value) => value / 255)] } } } };
  });
  return withEngine(record, found);
}
/** Of every style, or only of those that have the color `from`. */
export const withTextColor = (record: LayerRecord, color: string, from: string | null): LayerRecord => withTextColors(record, (own) => (from === null || own === from ? color : own));
/** Another size of the letters: of every style its share, and its lines with it. `sizes`: what each style has now. */
export function withLetterSize(record: LayerRecord, by: number, sizes: readonly { fontSize: number; leading: number | null }[]): LayerRecord {
  interface Run { StyleSheet?: { StyleSheetData?: Record<string, unknown> } }
  const found = textBlock(record), { StyleRun } = found.engine.EngineDict;
  StyleRun.RunArray = (StyleRun.RunArray as Run[]).map((run, index) => {
    const { fontSize, leading } = sizes[Math.min(index, sizes.length - 1)]!;
    return { ...run, StyleSheet: { ...run.StyleSheet, StyleSheetData: { ...run.StyleSheet?.StyleSheetData, FontSize: fontSize * by, ...(leading === null ? {} : { Leading: leading * by }) } } };
  });
  return withEngine(record, found);
}
/** Only `count` letters from `start` on take the color; the styles around them stay. */
export function withColorOn(record: LayerRecord, color: string, start: number, count: number): LayerRecord {
  interface Run { StyleSheet?: { StyleSheetData?: Record<string, unknown> } }
  const found = textBlock(record), runs = found.engine.EngineDict.StyleRun, FillColor = { Type: 1, Values: [1, ...readColor(color).map((value) => value / 255)] }, all: unknown[] = [], lengths: number[] = [];
  let at = 0;
  runs.RunLengthArray.forEach((length, index) => {
    const run = runs.RunArray[index] as Run, from = Math.max(at, start), to = Math.min(at + length, start + count);
    const painted = { ...run, StyleSheet: { ...run.StyleSheet, StyleSheetData: { ...run.StyleSheet?.StyleSheetData, FillColor } } };
    const parts: readonly (readonly [unknown, number])[] = to > from ? [[run, from - at], [painted, to - from], [run, at + length - to]] : [[run, length]];
    for (const [one, size] of parts) if (size > 0) { all.push(one); lengths.push(size); }
    at += length;
  });
  runs.RunArray = all; runs.RunLengthArray = lengths;
  return withEngine(record, found);
}
export const wordsIn = (record: LayerRecord): string => {
  const { block, wordsAt } = textBlock(record), count = viewOf(block.data).getUint32(wordsAt);
  return utf16.decode(block.data.subarray(wordsAt + 4, wordsAt + 4 + count * 2)).replace(/\0$/u, '').replaceAll('\r', '\n');
};

/** The one color of a layer whose picture has a single color, or null. */
export function onlyColor(picture: Picture): string | null {
  const { data } = picture;
  let first = -1;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 8) {
    if (first < 0 || data[at + 3]! > data[first + 3]!) first = at;
  }
  if (first < 0) return null;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 32 && [0, 1, 2].some((channel) => Math.abs(data[at + channel]! - data[first + channel]!) > 3 + 160 / data[at + 3]!)) return null;
  return colorText([data[first]!, data[first + 1]!, data[first + 2]!]);
}
/** Exactly two flat colors with soft edges between them, one of them `from`: that one gets the new color. False, and nothing is changed, when the picture is anything else, also when an even area has a color between the two. */
export function oneOfTwo({ data, width }: Picture, from: string, to: string): boolean {
  const a = readColor(from), c = readColor(to), far = (at: number, one: readonly number[]): number => Math.max(...[0, 1, 2].map((channel) => Math.abs(data[at + channel]! - one[channel]!))), counts = new Map<number, number>();
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 250 && far(at, a) > 6) { const own = data[at]! << 16 | data[at + 1]! << 8 | data[at + 2]!; counts.set(own, (counts.get(own) ?? 0) + 1); }
  const [other] = [...counts].sort((x, y) => y[1] - x[1])[0] ?? [];
  if (other === undefined) return false;
  const b = [other >>> 16, other >>> 8 & 255, other & 255], way = [0, 1, 2].map((channel) => b[channel]! - a[channel]!), long = way.reduce((sum, one) => sum + one * one, 0), next = new Uint8ClampedArray(data), between = new Float32Array(data.length / 4);
  let isThere = false;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3]! < 9) continue;
    const share = Math.min(1, Math.max(0, way.reduce((sum, one, channel) => sum + one * (data[at + channel]! - a[channel]!), 0) / long));
    if (far(at, a.map((one, channel) => one + way[channel]! * share)) > 4 + 160 / data[at + 3]!) return false;
    if (share < 0.02) isThere = true;
    else if (share < 0.98) between[at / 4] = share;
    for (let channel = 0; channel < 3; channel += 1) next[at + channel] = c[channel]! * (1 - share) + b[channel]! * share;
  }
  // Three by three pixels of one tone in between: no edge is so wide and so even.
  const isArea = (at: number): boolean => [0, 1, 2, width, width + 1, width + 2, width * 2, width * 2 + 1, width * 2 + 2].every((step) => between[at + step]! > 0 && Math.abs(between[at + step]! - between[at]!) < 0.02);
  for (let at = 0; at + width * 2 + 2 < between.length; at += 1) if (between[at]! > 0 && at % width < width - 2 && isArea(at)) return false;
  if (isThere) data.set(next);
  return isThere;
}
export const withFillColor = (file: PsdParts, record: LayerRecord, color: string): LayerRecord => {
  const [r, g, b] = readColor(color);
  const made = makeRecord(file, { vectorFill: { type: 'color', color: { r, g, b } } });
  if (!record.blocks.some(({ key }) => key === 'vscg')) return withBlocks(record, ['SoCo'], made.blocks);
  // Newer shapes keep the color in `vscg`: the four letters SoCo, then the same content.
  const plain = made.blocks.find(({ key }) => key === 'SoCo');
  if (!plain) throw new Error('This shape keeps its color in a way this kit does not know.');
  const data = new Uint8Array(plain.data.length + 4);
  data.set(Uint8Array.from('SoCo', (letter) => letter.charCodeAt(0)));
  data.set(plain.data, 4);
  return withBlocks(record, ['vscg', 'SoCo'], [{ ...plain, key: 'vscg', data }, plain].filter(({ key }) => record.blocks.some((old) => old.key === key)));
};
