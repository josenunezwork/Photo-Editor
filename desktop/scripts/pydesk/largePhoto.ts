/** Whether a photo among what a program is given is so large that its Python should give memory back at once. */
import { closeSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';

/** In pixels. Of one of 48 megapixels a plain cut-out held 5.2 GB, and 2.3 with the switch; up to 12 megapixels it makes no difference, and programs take a third longer. */
const LARGE = 24_000_000;
/** In bytes, for a file that says its size in none of the two ways read here, such as a layered one. */
const HEAVY = 4 * 1024 ** 2;
/** Real photos have about ten parts before their size. */
const MOST_PARTS = 500;
const PNG = 0x89504e47, JPEG = 0xffd8;

function isLarge(path: string): boolean {
  const file = openSync(path, 'r'), bytes = Buffer.alloc(24), read = (at: number): number => readSync(file, bytes, 0, 24, at);
  try {
    if (read(0) < 24) return false;
    if (bytes.readUInt32BE(0) === PNG) return bytes.readUInt32BE(16) * bytes.readUInt32BE(20) >= LARGE;
    if (bytes.readUInt16BE(0) === JPEG) {
      for (let at = 2, parts = 0; parts < MOST_PARTS && read(at) >= 9 && bytes[0] === 0xff; parts += 1, at += 2 + bytes.readUInt16BE(2)) {
        // C4, C8 and CC are tables and no frame.
        if (bytes[1]! >= 0xc0 && bytes[1]! <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(bytes[1]!)) return bytes.readUInt16BE(5) * bytes.readUInt16BE(7) >= LARGE;
      }
    }
    return fstatSync(file).size >= HEAVY;
  } finally { closeSync(file); }
}

/** `folder`: of the files given, which may not be there. */
export function hasLargePhoto(folder: string): boolean {
  try { return readdirSync(folder, { withFileTypes: true }).some((one) => one.isFile() && isLarge(join(folder, one.name))); } catch { return false; }
}
