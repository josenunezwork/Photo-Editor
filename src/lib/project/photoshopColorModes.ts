/**
 * Photoshop files that are not RGB. ag-psd refuses some of them by the color mode in the header, although it takes their
 * layers apart like any others. So CMYK and Lab are opened as if they were RGB, Indexed and Duotone as if they were gray,
 * and what that leaves to do to the colors is done here.
 */
import { getLayerImageData, readPsd, type Layer, type PixelData, type Psd, type ReadOptions } from 'ag-psd';

import type { ReadingLoss } from './layersLeftOut';

const INDEXED = 2, CMYK = 4, DUOTONE = 8, LAB = 9;
const GRAY = 1, RGB = 3;
const OPENED_AS: ReadonlyMap<number, number> = new Map([[INDEXED, GRAY], [CMYK, RGB], [DUOTONE, GRAY], [LAB, RGB]]);
/** Where the header keeps the color mode, in two bytes; the first is always 0. The color table of an Indexed file follows. */
const MODE_AT = 25, TABLE_SIZE_AT = 26, TABLE_AT = 30, TABLE_BYTES = 768;

export const isCmykMode = (mode: number): boolean => mode === CMYK;

export function assertReadableColorMode(mode: number, bitsPerChannel: number): void {
  const isRead = [0, GRAY, RGB, DUOTONE].includes(mode) || ([INDEXED, CMYK, LAB].includes(mode) && bitsPerChannel === 8);
  // Known by its name where a file that did not open is explained (`openDecodeReason`): it is not damaged.
  if (!isRead) throw Object.assign(new Error('This file uses a color mode that can’t be read here. Save it as RGB in the program it came from.'), { name: 'PhotoshopColorModeError' });
}

/** What became of the colors, or null for RGB. */
export function colorModeNote(mode: number): { readonly message: string; readonly loses?: ReadingLoss } | null {
  if (mode === RGB) return null;
  if (mode === CMYK) return { message: 'This file is made for print, in CMYK. Its colors became RGB without its color profile, so they can look different.', loses: 'look' };
  if (mode === DUOTONE) return { message: 'This Duotone file came in gray, without the colors of its inks.', loses: 'look' };
  if (mode === LAB) return { message: 'The Lab colors of this file became RGB. The strongest of them can look weaker.', loses: 'look' };
  return { message: `The ${mode === INDEXED ? 'color table' : mode === GRAY ? 'gray' : 'black and white'} of this file became RGB, which looks the same.` };
}

/** `readPsd` for every mode `assertReadableColorMode` lets through. The flattened picture of a CMYK file is not read. */
export function readPhotoshopFile(bytes: Uint8Array, options: ReadOptions): Psd {
  const mode = bytes[MODE_AT]!, openedAs = OPENED_AS.get(mode);
  if (openedAs === undefined) return readPsd(bytes, options);
  let psd: Psd;
  // Changed in place and put back before anyone else can look: a copy of the file could take another 512 MB.
  bytes[MODE_AT] = openedAs;
  try {
    psd = readPsd(bytes, mode === CMYK ? { ...options, skipCompositeImageData: true } : options);
  } finally {
    bytes[MODE_AT] = mode;
  }
  if (mode === CMYK || mode === LAB) markLayers(psd.children, mode);
  if (psd.imageData && mode === LAB) labToRgb(psd.imageData.data);
  if (psd.imageData && mode === INDEXED) paintFromTable(psd.imageData.data, bytes);
  return psd;
}

const showsAnAdjustment = (layers: readonly Layer[] | undefined): boolean => (layers ?? []).some((layer) => layer.hidden !== true && layer.opacity !== 0
  && (layer.adjustment !== undefined || showsAnAdjustment(layer.children)));

/**
 * No adjustment of a CMYK file can be taken over, and without it the photo would come in darker or in other colors than it was
 * saved. Such a file opens as its flattened picture, unless it was saved without one.
 */
export const looksRightOnlyFlat = (psd: Psd, mode: number): boolean => (
  mode === CMYK && psd.imageResources?.versionInfo?.hasRealMergedData !== false && showsAnAdjustment(psd.children)
);

/** ag-psd unpacks a layer by the mode noted on the layer itself. */
function markLayers(layers: readonly Layer[] | undefined, mode: number): void {
  for (const layer of layers ?? []) {
    if (layer.rawData) layer.rawData.colorMode = mode;
    markLayers(layer.children, mode);
  }
}

/** The pixels of a layer that came from `readPhotoshopFile`, in RGB. */
export function readLayerPixels(stored: Layer): PixelData | undefined {
  const pixels = getLayerImageData(stored);
  if (pixels && stored.rawData?.colorMode === LAB) labToRgb(pixels.data);
  return pixels;
}

function paintFromTable(data: PixelData['data'], bytes: Uint8Array): void {
  if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(TABLE_SIZE_AT, false) !== TABLE_BYTES) throw new Error('The color table of this file is damaged.');
  // All reds come first, then all greens, then all blues.
  for (let at = 0; at < data.length; at += 4) {
    const entry = TABLE_AT + data[at]!;
    data[at] = bytes[entry]!;
    data[at + 1] = bytes[entry + 256]!;
    data[at + 2] = bytes[entry + 512]!;
  }
}

const ENCODE_STEPS = 16_383;
let encoded: Uint8Array | null = null;

function encodeTable(): Uint8Array {
  return encoded ??= Uint8Array.from({ length: ENCODE_STEPS + 1 }, (_, step) => {
    const linear = step / ENCODE_STEPS;
    return Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));
  });
}

const labUncurve = (value: number): number => (value > 6 / 29 ? value ** 3 : (value - 4 / 29) * 108 / 841);

/** L, a and b as Photoshop stores them, against its D50 white, to sRGB, in place. */
function labToRgb(data: PixelData['data']): void {
  const encode = encodeTable();
  const channel = (linear: number): number => encode[linear <= 0 ? 0 : linear >= 1 ? ENCODE_STEPS : Math.round(linear * ENCODE_STEPS)]!;
  for (let at = 0; at < data.length; at += 4) {
    const middle = (data[at]! / 2.55 + 16) / 116;
    const x = labUncurve(middle + (data[at + 1]! - 128) / 500) * 0.96422;
    const y = labUncurve(middle);
    const z = labUncurve(middle - (data[at + 2]! - 128) / 200) * 0.82521;
    // From D50 to linear sRGB, with the usual Bradford step to its D65 white.
    data[at] = channel(3.1338561 * x - 1.6168667 * y - 0.4906146 * z);
    data[at + 1] = channel(-0.9787684 * x + 1.9161415 * y + 0.033454 * z);
    data[at + 2] = channel(0.0719453 * x - 0.2289914 * y + 1.4052427 * z);
  }
}
