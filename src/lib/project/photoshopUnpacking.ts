/**
 * Takes the pixels of a Photoshop file out one layer at a time, and says no before a file asks for more memory than it may.
 * `photoshop.ts` turns them into layers.
 */
import { getLayerImageData, getLayerMaskImageData, getLayerRealMaskImageData, readPsd, type Layer as PsdLayer, type LayerMaskData as PsdLayerMask, type PixelData as PsdPixelData } from 'ag-psd';

import { byteSizeText } from '@/lib/shell/byteFormat';
import { errorMessage } from '@/lib/platform/errors';

import { paintFill } from './photoshopFillLayer';
import { beginPsdInflate } from './psdCompressionAdapter';

/** All layers of a file together may unpack to this many times the limit above, as in `psdCompressionAdapter.ts`. */
const MAX_UNPACKED_SHARE = 4;

/** Typed error for PSD/PSB file-size and decoded-memory limits so callers can classify it without parsing copy. */
export class PhotoshopLimitError extends Error {
  readonly code: 'file-size' | 'decoded-memory';

  constructor(message: string, code: 'file-size' | 'decoded-memory' = 'decoded-memory') {
    super(message);
    this.name = 'PhotoshopLimitError';
    this.code = code;
  }
}

/** What one file may hold in memory, and what it holds so far. */
export interface UnpackBudget {
  maxDecodedBytes: number;
  /** What stays in memory: masks and embedded sources. */
  outputBytes: number;
  /** The largest layer or flattened picture. They are unpacked one at a time, so only one counts beside `outputBytes`. */
  largestPixelBytes: number;
  /** All that was unpacked so far, held or not. */
  unpackedBytes: number;
}

export const freeDecodedBytes = (context: UnpackBudget): number => context.maxDecodedBytes - context.outputBytes - context.largestPixelBytes;

export function reserveDecodedBytes(context: UnpackBudget, bytes: number, label: string): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > freeDecodedBytes(context)) {
    throw decodedLimitError(context, label);
  }

  context.outputBytes += bytes;
}

/** For pixels that are let go before the next are unpacked. */
export function reservePixelBytes(context: UnpackBudget, bytes: number, label: string): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || context.outputBytes + bytes > context.maxDecodedBytes) {
    throw decodedLimitError(context, label);
  }

  context.largestPixelBytes = Math.max(context.largestPixelBytes, bytes);
}

/** Also bounds the work and the graphics memory a small file can ask for, now that its layers are not held side by side. */
export const canUnpack = (context: UnpackBudget, bytes: number): boolean =>
  bytes <= context.maxDecodedBytes - context.outputBytes && context.unpackedBytes + bytes <= context.maxDecodedBytes * MAX_UNPACKED_SHARE;

export function countUnpackedBytes(context: UnpackBudget, bytes: number, label: string): void {
  if (bytes > context.maxDecodedBytes) throw decodedLimitError(context, label);
  context.unpackedBytes += bytes;
  const most = context.maxDecodedBytes * MAX_UNPACKED_SHARE;
  if (context.unpackedBytes > most) throw new PhotoshopLimitError(`The layers of this PSD would exceed the ${byteSizeText(most)} limit for all of them together.`);
}

const decodedLimitError = (context: UnpackBudget, label: string): PhotoshopLimitError =>
  new PhotoshopLimitError(`${label} would exceed the ${byteSizeText(context.maxDecodedBytes)} decoded-memory limit.`);

export function readPsdFailure(error: unknown): Error {
  const detail = errorMessage(error, String(error));
  return detail.includes('Exceeded memory limit')
    ? new PhotoshopLimitError(`Unable to read PSD: ${detail}`)
    : new Error(`Unable to read PSD: ${detail}`);
}

export const usedMask = (layer: PsdLayer): PsdLayerMask | undefined => layer.mask ?? layer.realMask;

const boxArea = ({ bottom = 0, left = 0, right = 0, top = 0 }: { bottom?: number; left?: number; right?: number; top?: number }): number =>
  Math.max(0, right - left) * Math.max(0, bottom - top);

/** Whether `mask`, of `layer`, has a bitmap, unpacked or not. */
export function maskHasPixels({ mask: userMask, rawData }: PsdLayer, mask: PsdLayerMask | undefined): boolean {
  if (!mask) return false;
  const channel = mask === userMask ? -2 : -3;
  return Boolean(mask.imageData) || (boxArea(mask) > 0 && rawData?.channels.some(({ data, id }) => id === channel && data) === true);
}

/** ag-psd makes a new bitmap for every channel that says it is this mask, however many there are. */
const maskArea = ({ mask, rawData, realMask }: PsdLayer): number => rawData!.channels.reduce((sum, { data, id }) =>
  sum + (!data ? 0 : id === -2 && mask ? boxArea(mask) : id === -3 && !mask && realMask ? boxArea(realMask) : 0), 0);

/** `stored` with its pixels and those of the mask in use. ag-psd checks no size here, so this does it first. */
export function unpackLayer(stored: PsdLayer, name: string, context: UnpackBudget): PsdLayer {
  if (!stored.rawData) return stored;
  const { mask, rawData, realMask, ...layer } = stored;
  countUnpackedBytes(context, (boxArea(stored) + maskArea(stored)) * 4 * Math.max(1, rawData.bitsPerChannel / 8), `PSD layer "${name}"`);
  try {
    return {
      ...layer,
      imageData: getLayerImageData(stored),
      mask: mask && { ...mask, imageData: getLayerMaskImageData(stored) },
      realMask: realMask && (mask ? realMask : { ...realMask, imageData: getLayerRealMaskImageData(stored) }),
    };
  } catch (error) {
    throw readPsdFailure(error);
  }
}

/** ag-psd's own `getCompositeImageData` forgets that a file is a PSB or has see-through parts, and checks no size. */
export function readPackedComposite(bytes: Uint8Array, maxDecodedBytes: number): PsdPixelData | undefined {
  try {
    return readPsd(bytes, {
      logMissingFeatures: false,
      skipLayerImageData: true,
      skipLinkedFilesData: true,
      skipThumbnail: true,
      totalMemoryLimit: maxDecodedBytes,
      useImageData: true,
    }).imageData;
  } catch (error) {
    throw readPsdFailure(error);
  }
}

/**
 * Whether the flattened Image Data section at the end of a PSD/PSB runs past `bytes.byteLength`.
 * Sums the section lengths and declared raw/RLE byte counts; trailing bytes after a complete
 * composite are allowed, and unsupported compressions return false so the reader reports them.
 */
export function isPsdCompositeTruncated(
  bytes: Uint8Array,
  header: { bitsPerChannel: number; channels: number; height: number; version: number; width: number },
): boolean {
  const large = header.version === 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 26;
  // Color mode data (4 B), image resources (4 B), layer and mask information (4 B in PSD, 8 B in PSB).
  for (const wide of [false, false, large]) {
    const size = wide ? 8 : 4;
    if (offset + size > bytes.byteLength) return true;
    const length = wide
      ? view.getUint32(offset, false) * 0x1_0000_0000 + view.getUint32(offset + 4, false)
      : view.getUint32(offset, false);
    if (!Number.isSafeInteger(length) || offset + size + length > bytes.byteLength) return true;
    offset += size + length;
  }
  if (offset + 2 > bytes.byteLength) return true;
  const compression = view.getUint16(offset, false);
  offset += 2;

  if (compression === 0) {
    const rowBytes = header.bitsPerChannel === 1
      ? Math.ceil(header.width / 8)
      : header.width * (header.bitsPerChannel / 8);
    const totalBytes = header.channels * header.height * rowBytes;
    return !Number.isSafeInteger(totalBytes) || offset + totalBytes > bytes.byteLength;
  }

  if (compression === 1) {
    const scanlines = header.channels * header.height;
    const countSize = large ? 4 : 2;
    const tableBytes = scanlines * countSize;
    if (!Number.isSafeInteger(tableBytes) || offset + tableBytes > bytes.byteLength) return true;
    let dataBytes = 0;
    for (let index = 0; index < scanlines; index += 1) {
      const at = offset + index * countSize;
      dataBytes += large ? view.getUint32(at, false) : view.getUint16(at, false);
      if (offset + tableBytes + dataBytes > bytes.byteLength) return true;
    }
    return false;
  }

  return false;
}

// Each of these stands alone on purpose: a closure written beside unpacked pixels would keep them in memory.
export const valueReader = <T>(value: T) => () => value;
export const clearReader = (width: number, height: number) => () => ({ data: new Uint8ClampedArray(width * height * 4), height, width });
export const fillReader = (width: number, height: number, hex: string) => () => paintFill(width, height, hex);
export const maskReader = (stored: PsdLayer, name: string, context: UnpackBudget) => () => usedMask(unpackLayer(stored, name, context))!;
export const layerReader = (stored: PsdLayer) => () => {
  // What the whole file unpacks to was counted while it was read, so each later layer counts on its own.
  beginPsdInflate();
  return getLayerImageData(stored)!;
};
