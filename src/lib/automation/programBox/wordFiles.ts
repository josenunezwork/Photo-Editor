/**
 * Which files are read as words: lists and notes, told by their kind and by what is in them. Photos of kinds that nobody decodes here hold the place
 * they were taken at and people's names as plain letters, and whatever is read as words can go to a model; a new name makes no list of one.
 */
import { isList } from './manyNames';

/** More than any list for a shop: about 200,000 rows. */
const MOST_MEGABYTES = 16;
/** How a JPEG, a GIF, a PDF and a PostScript file begin: they can do without a zero byte. */
const NO_WORDS: readonly (readonly number[])[] = [[0xff, 0xd8, 0xff], [0x47, 0x49, 0x46, 0x38], [0x25, 0x50, 0x44, 0x46], [0x25, 0x21, 0x50, 0x53]];
/** One stray sign in so many is a slip of whoever wrote the list. */
const STRAY = 200;

function arePlain(bytes: Uint8Array): boolean {
  if (bytes.byteLength > MOST_MEGABYTES * 1024 ** 2 || NO_WORDS.some((sign) => sign.every((byte, at) => bytes[at] === byte))) return false;
  let strays = 0;
  for (const byte of bytes) {
    if (byte === 0) return false;
    if (byte < 32 && (byte < 9 || byte > 13)) strays += 1;
  }
  return strays <= Math.ceil(bytes.byteLength / STRAY);
}

/** What stands in it, or null when it is no file of words, whatever its name says. */
export const textOf = (name: string, bytes: Uint8Array): string | null => (isList(name) && arePlain(bytes) ? new TextDecoder().decode(bytes) : null);

/** For whoever asked for the words of another file, and can go on without them. */
export const noWords = (name: string): string => (isList(name)
  ? `“${name}” holds no plain words, whatever its name says, or is larger than ${MOST_MEGABYTES.toString()} MB. Go on without it, or ask for it as plain text.`
  : `“${name}” is no list and no note, so nothing of it can be read here: readText takes .csv, .tsv, .txt, .json and .md. Go on without it; if it is a photo, ask for it as .jpg or .png.`);
