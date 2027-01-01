/**
 * The door to Claude for a job of the Python desk: what comes out of it may be sent, and nothing else. A picture is opened here and written anew from its
 * pixels, so that no part of a file which a program or a stranger made goes along. For whoever asks Claude; the window does not load it.
 */
import { decode, encode } from 'jpeg-js';

import { notOnList, type DeskPart, type DeskPixels, type DeskSending } from './deskSends';

type OfPicture = 'photo' | 'view' | 'result';
type Words = Exclude<DeskPart, { readonly is: OfPicture }>;
/** A piece as the desk has it, its pictures as JPEG files. */
export type DeskAskedPart = Words | { readonly is: 'photo'; readonly name: string; readonly jpeg: Uint8Array } | { readonly is: 'view'; readonly jpeg: Uint8Array } | { readonly is: 'result'; readonly jpeg: Uint8Array };
/** In the order they came; `jpeg` is written here. */
export type DeskGoingPart = { readonly text: string } | { readonly jpeg: Uint8Array };

/** More than any view of the desk has: 3100 by 1544, written at quality 90. */
const MOST_FILE_BYTES = 8 * 1024 * 1024, MOST_MEGAPIXELS = 6, QUALITY = 90;

function pixelsOf(jpeg: Uint8Array): DeskPixels | null {
  if (jpeg.byteLength > MOST_FILE_BYTES) return null;
  // Only these three: with its picture jpeg-js gives the EXIF and the comments of the file, and would write them into the next one.
  try { const { data, height, width } = decode(jpeg, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: MOST_MEGAPIXELS, maxMemoryUsageInMB: 256 }); return { data, height, width }; } catch { return null; }
}

/** `refused`: the kinds of the pieces that may not go. Then none of the question goes. */
export function questionThatMayGo(asked: readonly DeskAskedPart[], sending: DeskSending): { readonly goes: readonly DeskGoingPart[] } | { readonly refused: readonly string[] } {
  const refused: string[] = [], parts = asked.flatMap((part): DeskPart[] => {
    if (part.is !== 'photo' && part.is !== 'view' && part.is !== 'result') return [part];
    const picture = pixelsOf(part.jpeg);
    if (picture) return [part.is === 'photo' ? { is: part.is, name: part.name, picture } : { is: part.is, picture }];
    refused.push(part.is);
    return [];
  });
  refused.push(...notOnList(parts, sending));
  if (refused.length > 0) return { refused };
  return { goes: parts.map((part) => (part.is === 'photo' || part.is === 'view' || part.is === 'result' ? { jpeg: new Uint8Array(encode(part.picture, QUALITY).data) } : { text: part.text })) };
}
