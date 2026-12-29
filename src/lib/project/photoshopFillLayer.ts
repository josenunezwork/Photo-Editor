import type { Color, Layer } from 'ag-psd';

const inkOf = (percent: number): number => Math.round(percent * 2.55);

/** Photoshop keeps no pixels for a layer of one color, only the color; one cut by a path without pixels is left to the reader. */
export function plainFillColor({ imageData, mask, rawData, text, vectorFill, vectorMask }: Layer): Color | null {
  // The mask may still be packed.
  const hasMaskPixels = mask?.imageData !== undefined || rawData?.channels.some(({ data, id }) => id === -2 && data) === true;
  if (imageData || text || vectorFill?.type !== 'color' || (vectorMask && !hasMaskPixels)) return null;
  const { color } = vectorFill;
  // A fill keeps its inks in percent, unlike text, whose inks ag-psd brings to 255.
  return 'c' in color ? { c: inkOf(color.c), m: inkOf(color.m), y: inkOf(color.y), k: inkOf(color.k) } : color;
}

/** `hex` is `#rrggbb`. */
export function paintFill(width: number, height: number, hex: string): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const data = new Uint8ClampedArray(width * height * 4);
  const pixel = new DataView(new ArrayBuffer(4));
  pixel.setUint32(0, Number.parseInt(hex.slice(1), 16) * 256 + 255);
  new Uint32Array(data.buffer).fill(new Uint32Array(pixel.buffer)[0]!);
  return { width, height, data };
}
