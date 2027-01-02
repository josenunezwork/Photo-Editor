/** A picture that the desk made, as its own numbers and not as a screen would show them, and what of it is new on the photo it was made of. */
import { decodeBlobToImageData } from '@/lib/export/exportFormats';
import { canDecodePng16WithoutColorConversion, canDecodePngWithoutColorConversion, decodePngPixels, decodePngPixels16 } from '@/lib/image/pngDecoder';

export interface DeskPixels { readonly width: number; readonly height: number; readonly data: Uint8Array<ArrayBuffer> }
/** As the bridge gives a file of a job. */
export type DeskTaken = { readonly bytes: Uint8Array } | { readonly width: number; readonly height: number; readonly pixels: Uint8Array };
export type DeskPicture =
  | { readonly is: 'same' }
  /** Only what is new, on clear ground: all else is the photo itself, still there below. */
  | { readonly is: 'over'; readonly left: number; readonly top: number; readonly picture: DeskPixels }
  /** All there is to be seen: it has another size, or it is clearer somewhere than the photo, and cannot lie on it like that. */
  | { readonly is: 'whole'; readonly picture: DeskPixels };

/** As numbers of four bytes, which begin at a multiple of four. */
const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset % 4 === 0 ? bytes as Uint8Array<ArrayBuffer> : bytes.slice());
const inFours = ({ data }: DeskPixels): Uint32Array => new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);

/** The desk writes its PNG files anew with 8 bits and no profile, and then not one number is worked out: a screen would mix the clear ones and round them. */
export async function readTaken(taken: DeskTaken): Promise<DeskPixels> {
  if ('pixels' in taken) return { width: taken.width, height: taken.height, data: own(taken.pixels) };
  const { bytes } = taken;
  if (canDecodePngWithoutColorConversion(bytes)) { const { data, height, width } = await decodePngPixels(bytes); return { width, height, data: own(data) }; }
  if (canDecodePng16WithoutColorConversion(bytes)) { const { data, height, width } = await decodePngPixels16(bytes); return { width, height, data: Uint8Array.from(data, (one) => Math.round(one / 257)) }; }
  const { data, height, width } = await decodeBlobToImageData(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  return { width, height, data: own(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)) };
}

/** `was`: the photo as it went to the desk. */
export function onPhoto(made: DeskPixels, was: DeskPixels | null): DeskPicture {
  const { height, width } = made;
  if (width !== was?.width || height !== was.height) return { is: 'whole', picture: made };
  const now = inFours(made), before = inFours(was);
  let left = width, top = height, right = 0, bottom = 0;
  /** Nobody sees the color of what is wholly clear. */
  const isNew = (p: number): boolean => now[p] !== before[p] && (now[p]! >>> 24 !== 0 || before[p]! >>> 24 !== 0);
  for (let p = 0, y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (!isNew(p)) continue;
    if (now[p]! >>> 24 !== 255 && before[p]! >>> 24 !== 0) return { is: 'whole', picture: made };
    if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; bottom = y + 1;
  }
  if (right === 0) return { is: 'same' };
  const wide = right - left, out = new Uint32Array(wide * (bottom - top));
  // Unchanged pixels stay clear (alpha 0) with the photo's own RGB so downscaled filtering never mixes black into the rim.
  for (let to = 0, y = top; y < bottom; y += 1) for (let p = y * width + left, end = p + wide; p < end; p += 1, to += 1) out[to] = isNew(p) ? now[p]! : now[p]! & 0x00ffffff;
  return { is: 'over', left, top, picture: { width: wide, height: bottom - top, data: new Uint8Array(out.buffer) } };
}
