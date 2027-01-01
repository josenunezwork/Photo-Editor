/**
 * The door to Claude for a job of the Python desk: what comes out of it may be sent, and nothing else. Of a picture's file only what draws the picture goes:
 * its size, its tables and its one scan. All else that a program or a stranger laid into it stays here. No picture is decoded, so no file takes long. For
 * whoever asks Claude; the window does not load it.
 */
import { notOnList, type DeskPart, type DeskPictureSize, type DeskSending } from './deskSends';

type OfPicture = 'photo' | 'view' | 'result';
type Words = Exclude<DeskPart, { readonly is: OfPicture }>;
/** A piece as the desk has it, its pictures as JPEG files. */
export type DeskAskedPart = Words | { readonly is: 'photo'; readonly name: string; readonly jpeg: Uint8Array } | { readonly is: 'view'; readonly jpeg: Uint8Array } | { readonly is: 'result'; readonly jpeg: Uint8Array };
/** In the order they came; `jpeg` is written here. */
export type DeskGoingPart = { readonly text: string } | { readonly jpeg: Uint8Array };
interface Picture extends DeskPictureSize { readonly jpeg: Uint8Array }

/** More than any view of the desk has: 3100 by 1544, written at quality 90. */
const MOST_FILE_BYTES = 8 * 1024 * 1024, /** Uncompressed it would be as much. */ MOST_BYTES_A_PIXEL = 3, MOST_BESIDE = 4096;
/** Start, and the plainest first part: it says only that the three channels are luminance and two of color. */
const START = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0], END = [0xff, 0xd9];

/** The table that a part holds, by its kind and number, or null: one table, whole, and nothing behind it. */
function tableOf(marker: number, body: Uint8Array): string | null {
  const id = body[0] ?? 255;
  if (marker === 0xdb) return id < 4 && body.length === 65 ? `quant ${id.toString()}` : null;
  const values = body.subarray(1, 17).reduce((sum, one) => sum + one, 0);
  return [0x00, 0x01, 0x10, 0x11].includes(id) && values <= 256 && body.length === 17 + values ? `code ${id.toString()}` : null;
}
/** Several tables may stand in one part. */
function tablesIn(marker: number, body: Uint8Array): readonly string[] | null {
  const all: string[] = [];
  for (let at = 0; at < body.length;) {
    const size = marker === 0xdb ? 65 : 17 + body.subarray(at + 1, at + 17).reduce((sum, one) => sum + one, 0), one = tableOf(marker, body.subarray(at, at + size));
    if (one === null) return null;
    all.push(one); at += size;
  }
  return all;
}
/** A plain JPEG of one scan, as the desk writes them, without anything in it that is not the picture; null for any other file. */
export function onlyPicture(file: Uint8Array): Picture | null {
  if (file.byteLength > MOST_FILE_BYTES || file[0] !== 0xff || file[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [], tables = new Set<string>();
  let size: (DeskPictureSize & { readonly channels: number }) | null = null;
  for (let at = 2; at + 4 <= file.length;) {
    const marker = file[at + 1]!, length = (file[at + 2]! << 8) | file[at + 3]!, next = at + 2 + length, body = file.subarray(at + 4, next);
    if (file[at] !== 0xff || length < 2 || next > file.length) return null;
    if (marker === 0xdb || marker === 0xc4) {
      const some = tablesIn(marker, body);
      if (!some || some.some((one) => tables.has(one)) || new Set(some).size < some.length) return null;
      for (const one of some) tables.add(one);
      kept.push(file.subarray(at, next));
    } else if (marker === 0xc0) {
      const channels = body[5] ?? 0;
      if (size || body[0] !== 8 || ![1, 3].includes(channels) || body.length !== 6 + channels * 3) return null;
      size = { height: (body[1]! << 8) | body[2]!, width: (body[3]! << 8) | body[4]!, channels };
      kept.push(file.subarray(at, next));
    } else if (marker === 0xdd) { if (length !== 4 || tables.has('restart')) return null; tables.add('restart'); kept.push(file.subarray(at, next)); } else if (marker === 0xda) {
      if (!size || body[0] !== size.channels || body.length !== 4 + size.channels * 2) return null;
      let end = file.indexOf(0xff, next);
      while (end >= 0 && end + 1 < file.length && (file[end + 1] === 0 || (file[end + 1]! >= 0xd0 && file[end + 1]! <= 0xd7))) end = file.indexOf(0xff, end + 2);
      if (end < 0 || file[end + 1] !== END[1] || end - next > size.width * size.height * MOST_BYTES_A_PIXEL + MOST_BESIDE) return null;
      const all = [Uint8Array.from(START), ...kept, file.subarray(at, end), Uint8Array.from(END)], jpeg = new Uint8Array(all.reduce((sum, one) => sum + one.length, 0));
      let to = 0;
      for (const one of all) { jpeg.set(one, to); to += one.length; }
      return { width: size.width, height: size.height, jpeg };
    } else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) return null;
    at = next;
  }
  return null;
}

/** `refused`: the kinds of the pieces that may not go. Then none of the question goes. */
export function questionThatMayGo(asked: readonly DeskAskedPart[], sending: DeskSending): { readonly goes: readonly DeskGoingPart[] } | { readonly refused: readonly string[] } {
  const refused: string[] = [], parts: DeskPart[] = [], goes: DeskGoingPart[] = [];
  for (const part of asked) {
    if (part.is !== 'photo' && part.is !== 'view' && part.is !== 'result') { parts.push(part); goes.push({ text: part.text }); continue; }
    const picture = onlyPicture(part.jpeg);
    if (!picture) { refused.push(part.is); continue; }
    const { height, jpeg, width } = picture;
    parts.push(part.is === 'photo' ? { is: part.is, name: part.name, picture: { width, height } } : { is: part.is, picture: { width, height } });
    goes.push({ jpeg });
  }
  refused.push(...notOnList(parts, sending));
  return refused.length > 0 ? { refused } : { goes };
}
