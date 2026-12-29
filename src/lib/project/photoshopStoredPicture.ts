/**
 * The finished picture at the end of a Photoshop file: where it lies, whether all of it is there, and which of its channels
 * is its transparency. ag-psd fills what a cut-off file lacks with nothing, and takes a saved selection for transparency.
 */
const COLORS_BY_MODE: ReadonlyMap<number, number> = new Map([[3, 3], [4, 4], [9, 3]]);
const PSB = 2, HEADER_BYTES = 26, RAW = 0, RUN_LENGTH = 1;
/** Image resource 1053: a number for each channel beside the colors. 0 is the transparency, others are saved selections and spot inks. */
const CHANNEL_NUMBERS = 1053;

/** The layers of the file are whole, only its finished picture is not. */
export class PhotoshopPictureCutOffError extends Error {
  override readonly name = 'PhotoshopPictureCutOffError';

  constructor() { super('This file ends too early.'); }
}

export interface StoredPicture {
  /** Where its compression is noted; the data follows. */
  readonly at: number;
  /** Where the header, the color table and the image resources end. */
  readonly layersAt: number;
  readonly colors: number;
  readonly hasTransparency: boolean;
}

/** A plain error where the file ends before its picture begins: then its layers are not whole either. */
export function findStoredPicture(bytes: Uint8Array): StoredPicture {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isLarge = view.getUint16(4, false) === PSB, channels = view.getUint16(12, false), colors = COLORS_BY_MODE.get(view.getUint16(24, false)) ?? 1;
  const sizeAt = (at: number, isWide: boolean): number => {
    if (at + (isWide ? 8 : 4) > bytes.length) throw new Error('This file ends too early.');
    return isWide ? view.getUint32(at, false) * 2 ** 32 + view.getUint32(at + 4, false) : view.getUint32(at, false);
  };
  const resourcesAt = HEADER_BYTES + 4 + sizeAt(HEADER_BYTES, false);
  const layersAt = resourcesAt + 4 + sizeAt(resourcesAt, false);
  const wide = isLarge ? 8 : 4;
  const layerBytes = sizeAt(layersAt, isLarge), at = layersAt + wide + layerBytes;
  if (at > bytes.length) throw new Error('This file ends too early.');
  if (at + 2 > bytes.length) throw new PhotoshopPictureCutOffError();

  let hasTransparency = channels > colors;
  if (hasTransparency) {
    const numbers = findImageResource(bytes, CHANNEL_NUMBERS);
    // Without the numbers, a count of layers below zero says it. Without layers, other programs mean transparency.
    if (numbers) hasTransparency = Array.from({ length: Math.floor(numbers.size / 4) }, (_, index) => view.getUint32(numbers.at + index * 4, false)).includes(0);
    else if (layerBytes >= wide + 2 && sizeAt(layersAt + wide, isLarge) >= 2) hasTransparency = view.getInt16(layersAt + wide * 2, false) < 0;
  }
  return { at, colors, hasTransparency, layersAt };
}

export function findImageResource(bytes: Uint8Array, wanted: number): { readonly at: number; readonly size: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const from = HEADER_BYTES + 4 + view.getUint32(HEADER_BYTES, false);
  const end = Math.min(bytes.length, from + 4 + (from + 4 <= bytes.length ? view.getUint32(from, false) : 0));
  for (let at = from + 4; at + 12 <= end;) {
    const nameBytes = view.getUint8(at + 6) + 1, sizeAt = at + 6 + nameBytes + nameBytes % 2;
    if (sizeAt + 4 > end) return null;
    const size = view.getUint32(sizeAt, false);
    if (view.getUint16(at + 4, false) === wanted) return sizeAt + 4 + size <= end ? { at: sizeAt + 4, size } : null;
    at = sizeAt + 4 + size + size % 2;
  }
  return null;
}

/**
 * `bytes`, or a small file with only the picture where ag-psd would take the wrong channels. Throws for a picture that is
 * not all there. Not for CMYK, whose picture ag-psd cannot read.
 */
export function fileWithStoredPicture(bytes: Uint8Array): Uint8Array {
  const { at, colors, hasTransparency, layersAt } = findStoredPicture(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isLarge = view.getUint16(4, false) === PSB, channels = view.getUint16(12, false), depth = view.getUint16(22, false);
  const height = view.getUint32(14, false), width = view.getUint32(18, false), compression = view.getUint16(at, false);
  if (compression !== RAW && compression !== RUN_LENGTH) return bytes;
  const used = colors + (hasTransparency ? 1 : 0), dataAt = at + 2;
  const countBytes = isLarge ? 4 : 2, tableBytes = compression === RAW ? 0 : channels * height * countBytes;
  let size = used * height * (depth === 1 ? Math.ceil(width / 8) : width * depth / 8);
  if (compression === RUN_LENGTH) {
    if (dataAt + tableBytes > bytes.length) throw new PhotoshopPictureCutOffError();
    size = 0;
    for (let row = 0; row < used * height; row += 1) size += isLarge ? view.getUint32(dataAt + row * 4, false) : view.getUint16(dataAt + row * 2, false);
  }
  if (dataAt + tableBytes + size > bytes.length) throw new PhotoshopPictureCutOffError();
  if (channels === colors || (hasTransparency && channels === 4 && colors === 3)) return bytes;

  const usedTable = compression === RAW ? 0 : used * height * countBytes, headBytes = layersAt + (isLarge ? 8 : 4);
  const file = new Uint8Array(headBytes + 2 + usedTable + size);
  file.set(bytes.subarray(0, layersAt));
  // Four channels make ag-psd read the last one as transparency, in gray too, where it is the second.
  new DataView(file.buffer).setUint16(12, hasTransparency ? 4 : colors, false);
  file.set(bytes.subarray(at, dataAt + usedTable), headBytes);
  file.set(bytes.subarray(dataAt + tableBytes, dataAt + tableBytes + size), headBytes + 2 + usedTable);
  return file;
}
