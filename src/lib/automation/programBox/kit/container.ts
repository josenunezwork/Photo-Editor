/**
 * A Photoshop file cut into its parts and put together again, without understanding most of them. Every part stays the
 * bytes it was, so a layer nobody touched is written back exactly, with everything in it that no reader here knows.
 */

/** Blocks whose length takes eight bytes in a .psb. */
const LONG_BLOCKS: ReadonlySet<string> = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD', 'cinf', 'lnkE', 'pths', 'extn']);

// What the kit works with. All else in a file is blanked before it goes into the box (programBox/hiddenNotes.ts), so whoever reads one more kind here names it here.
/** Parts of a layer: name, number, group, mask, mode, words, fills, shapes, effects, adjustments and smart objects. */
export const LAYER_PARTS: ReadonlySet<string> = new Set([
  'luni', 'lnsr', 'lyid', 'lyvr', 'lsct', 'lsdk', 'lspf', 'lclr', 'clbl', 'infx', 'knko', 'iOpa', 'fxrp', 'brst', 'lmgm', 'vmgm', 'sn2P', 'tsly', 'LMsk', 'TySh', 'tySh',
  'SoCo', 'GdFl', 'PtFl', 'vmsk', 'vsms', 'vowv', 'vogk', 'vstk', 'vscg', 'lfx2', 'lmfx', 'lrFX', 'lfxs', 'artb', 'artd', 'PlLd', 'plLd', 'SoLd', 'SoLE', 'Lr16', 'Lr32',
  'brit', 'levl', 'curv', 'expA', 'vibA', 'hue ', 'hue2', 'blnc', 'blwh', 'phfl', 'mixr', 'clrL', 'nvrt', 'post', 'thrs', 'grdm', 'selc', 'CgEd',
]);
/** Files inside of this one. */
export const LINKED_PARTS: ReadonlySet<string> = new Set(['lnk2', 'lnkD', 'lnk3', 'lnkE']);
/** Resolution, which layers belong together, guides, the color profile, whether the finished picture is true, the choice of layers, and paths. Of 1050, 1036 and 1065 only that they are there. */
export const isKeptResource = (id: number): boolean => [1005, 1024, 1026, 1032, 1039, 1057, 1069, 1072].includes(id) || (id >= 2000 && id <= 2997);

export interface Rect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export interface Block { readonly sig: string; readonly key: string; readonly data: Uint8Array; /** Filling bytes after the data, as found. */ readonly pad: number }
export interface Channel { readonly id: number; /** Two bytes that name the packing, then the data. */ readonly data: Uint8Array }
export interface Resource { readonly sig: string; readonly id: number; readonly name: Uint8Array; readonly data: Uint8Array }

export interface LayerRecord {
  rect: Rect;
  channels: readonly Channel[];
  blend: string;
  opacity: number;
  clipping: number;
  flags: number;
  filler: number;
  mask: Uint8Array;
  ranges: Uint8Array;
  name: Uint8Array;
  blocks: readonly Block[];
}

export interface PsdParts {
  readonly version: 1 | 2;
  readonly channels: number;
  width: number;
  height: number;
  readonly depth: number;
  readonly mode: number;
  readonly modeData: Uint8Array;
  resources: readonly Resource[];
  /** `Lr16` or `Lr32` when the layers of a deep file lie in a block of their own. */
  readonly layersIn: string | null;
  /** The first see-through channel of the finished picture belongs to its layers. */
  readonly mergedAlpha: boolean;
  records: readonly LayerRecord[];
  /** The length of the layer part is a multiple of this, as found. */
  readonly round: 2 | 4;
  readonly globalMask: Uint8Array;
  blocks: readonly Block[];
  picture: Uint8Array;
}

const latin = (bytes: Uint8Array, at: number, count: number): string => String.fromCharCode(...bytes.subarray(at, at + count));

class Reader {
  at: number;
  private readonly view: DataView;
  constructor(readonly bytes: Uint8Array, private readonly long: boolean, start = 0) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.at = start;
  }
  u8(): number { this.at += 1; return this.view.getUint8(this.at - 1); }
  u16(): number { this.at += 2; return this.view.getUint16(this.at - 2); }
  i16(): number { this.at += 2; return this.view.getInt16(this.at - 2); }
  u32(): number { this.at += 4; return this.view.getUint32(this.at - 4); }
  i32(): number { this.at += 4; return this.view.getInt32(this.at - 4); }
  size(long = this.long): number { if (!long) return this.u32(); this.at += 8; return Number(this.view.getBigUint64(this.at - 8)); }
  text(count: number): string { this.at += count; return latin(this.bytes, this.at - count, count); }
  take(count: number): Uint8Array {
    if (count < 0 || this.at + count > this.bytes.length) throw new Error('This Photoshop file is damaged or cut off.');
    this.at += count;
    return this.bytes.subarray(this.at - count, this.at);
  }
  pascal(padTo: number): Uint8Array { const count = this.bytes[this.at]!; return this.take(Math.ceil((count + 1) / padTo) * padTo); }
}

function readBlocks(bytes: Uint8Array, long: boolean): Block[] {
  const blocks: Block[] = [], from = new Reader(bytes, long);
  while (from.at + 12 <= bytes.length) {
    const sig = from.text(4), key = from.text(4);
    if (sig !== '8BIM' && sig !== '8B64') throw new Error('This Photoshop file is damaged: a part of it starts in the wrong place.');
    const data = from.take(from.size(long && (sig === '8B64' || LONG_BLOCKS.has(key))));
    let pad = 0;
    while (from.at + pad < bytes.length && pad < 4 && !/^8B(?:IM|64)$/u.test(latin(bytes, from.at + pad, 4))) pad += 1;
    from.at += pad;
    blocks.push({ sig, key, data, pad });
  }
  return blocks;
}

function readRecords(bytes: Uint8Array, long: boolean): { records: LayerRecord[]; mergedAlpha: boolean } {
  if (bytes.length < 2) return { records: [], mergedAlpha: false };
  const from = new Reader(bytes, long), count = from.i16();
  const found = Array.from({ length: Math.abs(count) }, () => {
    const top = from.i32(), left = from.i32(), bottom = from.i32(), right = from.i32();
    const sizes = Array.from({ length: from.u16() }, () => ({ id: from.i16(), size: from.size() }));
    from.text(4);
    const blend = from.text(4), opacity = from.u8(), clipping = from.u8(), flags = from.u8(), filler = from.u8();
    const extra = new Reader(from.take(from.u32()), long);
    const mask = extra.take(extra.u32()), ranges = extra.take(extra.u32()), name = extra.pascal(4);
    return { sizes, record: { rect: { left, top, right, bottom }, blend, opacity, clipping, flags, filler, mask, ranges, name, blocks: readBlocks(extra.bytes.subarray(extra.at), long) } };
  });
  const records = found.map(({ record, sizes }) => ({ ...record, channels: sizes.map(({ id, size }) => ({ id, data: from.take(size) })) }));
  return { records, mergedAlpha: count < 0 };
}

export function splitPsd(bytes: Uint8Array): PsdParts {
  if (bytes.length < 26 || latin(bytes, 0, 4) !== '8BPS') throw new Error('This is not a Photoshop file.');
  const head = new Reader(bytes, false, 4), version = head.u16();
  if (version !== 1 && version !== 2) throw new Error(`This kit does not know version ${version.toString()} of the Photoshop format.`);
  head.at = 12;
  const channels = head.u16(), height = head.u32(), width = head.u32(), depth = head.u16(), mode = head.u16();
  const modeData = head.take(head.u32()), kept = new Reader(head.take(head.u32()), false), resources: Resource[] = [];
  while (kept.at + 12 <= kept.bytes.length) {
    const sig = kept.text(4), id = kept.u16(), name = kept.pascal(2), data = kept.take(kept.u32());
    kept.at += data.length % 2;
    resources.push({ sig, id, name, data });
  }
  const from = new Reader(bytes, version === 2, head.at), all = new Reader(from.take(from.size()), version === 2);
  const inPlace = all.bytes.length ? all.take(all.size()) : new Uint8Array();
  const globalMask = all.at + 4 <= all.bytes.length ? all.take(all.u32()) : new Uint8Array();
  const blocks = readBlocks(all.bytes.subarray(all.at), version === 2);
  const deep = blocks.find(({ data, key }) => (key === 'Lr16' || key === 'Lr32') && data.length > 2);
  return {
    version, channels, width, height, depth, mode, modeData, resources, layersIn: deep?.key ?? null,
    ...readRecords(deep?.data ?? inPlace, version === 2), round: (deep?.data ?? inPlace).length % 4 === 2 ? 2 : 4, globalMask, blocks, picture: bytes.subarray(from.at),
  };
}

class Writer {
  readonly parts: Uint8Array[] = [];
  length = 0;
  constructor(private readonly long: boolean) {}
  bytes(data: Uint8Array): this { this.parts.push(data); this.length += data.length; return this; }
  number(value: number, size: 1 | 2 | 4 | 8): this {
    const view = new DataView(new ArrayBuffer(size));
    if (size === 1) view.setUint8(0, value); else if (size === 2) view.setUint16(0, value); else if (size === 4) view.setUint32(0, value); else view.setBigUint64(0, BigInt(value));
    return this.bytes(new Uint8Array(view.buffer));
  }
  text(value: string): this { return this.bytes(Uint8Array.from(value, (letter) => letter.charCodeAt(0))); }
  size(value: number, long = this.long): this { return this.number(value, long ? 8 : 4); }
  zeros(count: number): this { return this.bytes(new Uint8Array(count)); }
  /** What `fill` writes, with its length before it, filled up to a multiple of `round`. */
  section(fill: (into: Writer) => void, round: number, long = false): this {
    const inner = new Writer(this.long);
    fill(inner);
    inner.zeros((round - inner.length % round) % round);
    this.size(inner.length, long);
    for (const part of inner.parts) this.bytes(part);
    return this;
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const part of this.parts) { out.set(part, at); at += part.length; }
    return out;
  }
}

function writeBlocks(into: Writer, blocks: readonly Block[], long: boolean): void {
  for (const { data, key, pad, sig } of blocks) into.text(sig).text(key).size(data.length, long && (sig === '8B64' || LONG_BLOCKS.has(key))).bytes(data).zeros(pad);
}

function writeRecords(into: Writer, { mergedAlpha, records, version }: PsdParts): void {
  const long = version === 2;
  into.number((mergedAlpha ? -records.length : records.length) & 0xffff, 2);
  for (const { blend, blocks, channels, clipping, filler, flags, mask, name, opacity, ranges, rect } of records) {
    for (const edge of [rect.top, rect.left, rect.bottom, rect.right]) into.number(edge >>> 0, 4);
    into.number(channels.length, 2);
    for (const { data, id } of channels) into.number(id & 0xffff, 2).size(data.length);
    into.text('8BIM').text(blend).number(opacity, 1).number(clipping, 1).number(flags, 1).number(filler, 1);
    into.section((extra) => { extra.size(mask.length, false).bytes(mask).size(ranges.length, false).bytes(ranges).bytes(name); writeBlocks(extra, blocks, long); }, 1);
  }
  for (const { channels } of records) for (const { data } of channels) into.bytes(data);
}

/** Rows of a finished picture as Photoshop packs them, channels `from` up to `to`: the length of each row, and the rows. Null for any other packing. */
function packedRows({ channels, height, picture, version }: Pick<PsdParts, 'channels' | 'height' | 'picture' | 'version'>, from: number, to: number): { lengths: Uint8Array; rows: Uint8Array } | null {
  const wide = version === 2 ? 4 : 2, view = new DataView(picture.buffer, picture.byteOffset, picture.byteLength), table = 2 + channels * height * wide;
  if (picture.length < table || view.getUint16(0) !== 1) return null;
  const sum = (first: number, last: number): number => { let all = 0; for (let row = first; row < last; row += 1) all += wide === 4 ? view.getUint32(2 + row * 4) : view.getUint16(2 + row * 2); return all; };
  const start = table + sum(0, from * height), end = start + sum(from * height, to * height);
  return end > picture.length ? null : { lengths: picture.subarray(2 + from * height * wide, 2 + to * height * wide), rows: picture.subarray(start, end) };
}

/**
 * The new finished picture `made` for `file`, with the channels behind the picture of `file` behind it: saved selections and spot colors stay
 * the bytes they were, and the file keeps its number of channels. Null where that cannot be: another packing, or clear places in a file that has no channel for them.
 */
export function withChannelsBehind(file: PsdParts, made: Pick<PsdParts, 'channels' | 'height' | 'picture' | 'version'>): Uint8Array | null {
  const own = file.mergedAlpha ? 4 : 3, behind = packedRows(file, own, file.channels), fresh = packedRows(made, 0, made.channels), wide = file.version === 2 ? 4 : 2;
  if (!behind || !fresh || made.channels > own || made.height !== file.height) return null;
  // A picture without clear places is written without their channel, and this file has one: every pixel of it is whole.
  const whole: number[] = [];
  for (let left = made.channels < own ? file.width : 0; left > 0; left -= 128) whole.push(left > 1 ? 257 - Math.min(128, left) : 0, 255);
  const into = new Writer(false).number(1, 2).bytes(fresh.lengths);
  for (let row = 0; row < (whole.length ? file.height : 0); row += 1) into.number(whole.length, wide);
  into.bytes(behind.lengths).bytes(fresh.rows);
  for (let row = 0; row < (whole.length ? file.height : 0); row += 1) into.bytes(Uint8Array.from(whole));
  return into.bytes(behind.rows).done();
}

/** Up to this width ag-psd packs a finished picture into a buffer that is too small for it, and leaves out what finds no room. */
const NARROW = 4;
/** A file that ag-psd wrote, with all of its finished picture. `pixels`: RGBA. */
export function withWholePicture(file: PsdParts, pixels: ArrayLike<number>): PsdParts {
  const { channels, height, version, width } = file;
  if (width > NARROW) return file;
  const wide = version === 2 ? 4 : 2, table = 2 + channels * height * wide, each = width + 1, picture = new Uint8Array(table + channels * height * each);
  picture[1] = 1;
  for (let row = 0; row < channels * height; row += 1) {
    const channel = Math.floor(row / height), from = (row % height) * width * 4, to = table + row * each;
    picture[2 + (row + 1) * wide - 1] = each;
    picture[to] = width - 1;
    for (let x = 0; x < width; x += 1) {
      const at = from + x * 4, value = pixels[at + channel] ?? 0, cover = channels > 3 && channel < 3 ? pixels[at + 3]! / 255 : 1;
      // Photoshop has white mixed into what is half clear.
      picture[to + 1 + x] = cover > 0 && cover < 1 ? value * cover + 255 * (1 - cover) : value;
    }
  }
  return { ...file, picture };
}

export function joinPsd(parts: PsdParts): Uint8Array {
  const { blocks, channels, depth, globalMask, height, layersIn, mode, modeData, picture, records, resources, round, version, width } = parts, long = version === 2;
  const into = new Writer(long).text('8BPS').number(version, 2).zeros(6).number(channels, 2).number(height, 4).number(width, 4).number(depth, 2).number(mode, 2);
  into.size(modeData.length, false).bytes(modeData);
  into.section((all) => {
    for (const { data, id, name, sig } of resources) all.text(sig).number(id, 2).bytes(name).size(data.length, false).bytes(data).zeros(data.length % 2);
  }, 1);
  into.section((all) => {
    if (!records.length && !globalMask.length && !blocks.length) return;
    if (layersIn || !records.length) all.size(0); else all.section((layers) => { writeRecords(layers, parts); }, round, long);
    all.size(globalMask.length, false).bytes(globalMask);
    writeBlocks(all, blocks.map((block) => {
      if (block.key !== layersIn) return block;
      const layers = new Writer(long);
      writeRecords(layers, parts);
      layers.zeros((round - layers.length % round) % round);
      const data = layers.done();
      return { ...block, data, pad: data.length % 4 };
    }), long);
  }, 2, long);
  return into.bytes(picture).done();
}

/** The most the reader of whole files takes: 2 GB of pixels, and no side over that of a .psd. Pixels that are read where they lie pass it by, so a size beyond this goes to it and is refused there. */
const MOST_SIDE = 30_000, MOST_PIXELS = 2 ** 29;
export const isReadWhereItLies = (width: number, height: number): boolean => width > 0 && height > 0 && width <= MOST_SIDE && height <= MOST_SIDE && width * height <= MOST_PIXELS;
