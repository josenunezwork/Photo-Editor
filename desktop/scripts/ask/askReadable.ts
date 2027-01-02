/**
 * What the desk's Python cannot read by itself, made readable on the app's side of the lock before a run: iPhone photos, lists in Excel, and drawings. A photo keeps its name and holds
 * upright sRGB pixels and nothing else, a list becomes the CSV that lies beside its name, a drawing stays one and loses what was noted in it. Any other file goes through as it is. Each is read where a Stop ends it, but for a photo, which takes some seconds at most.
 */
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { freeName, oneLine } from '@/lib/automation/programBox/fileNames';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

import { decodeSourceSrgb, sniffFormat, sniffHeic } from '../../../scripts/marketplaceBatch/decode';
import { drawSvg } from '../askHarness/svgDrawing';
import { LAYERED_FILE, whyNotLayered } from '../pydesk/layeredFile';
import { whyShut } from './askFiles';
import { readExcel } from './excelReading';

/** What a wish at the desk takes as a photo, and lists that are not text. */
export const DESK_TAKES = { photo: /\.(?:png|jpe?g|webp|tiff?|hei[cf]|svg|ps[db])$/iu, said: 'JPEG, PNG, WebP, TIFF, HEIC, SVG, PSD or PSB file', /** Lies beside photos and is none of them. */ beside: /\.svg$/iu } as const, EXCEL = /\.xls[xm]?$/iu;
/** Raise it when the same file would be made into something else. */
const MADE = 3, HEAD = 4096, EACH = 3, MOST_BYTES = 200_000_000;

/** `path`: what the program gets, or null where the file cannot be read. */
export interface ReadableFile { readonly from: string; readonly path: string | null }
interface Kept { readonly name: string }
class Unreadable extends Error {}

function headOf(path: string): Uint8Array {
  const file = openSync(path, 'r'), head = new Uint8Array(HEAD);
  try { return head.subarray(0, readSync(file, head, 0, HEAD, 0)); } finally { closeSync(file); }
}
type Maker = (bytes: Uint8Array<ArrayBuffer>, name: string, signal: AbortSignal) => Promise<{ readonly name: string; readonly data: Uint8Array | string; readonly said: readonly string[] }>;

const photoMaker: Maker = async (bytes, name) => {
  if (!sniffHeic(bytes)) throw new Unreadable(bytes.length ? 'there is no photo in it.' : 'it is empty.');
  const decoded = await decodeSourceSrgb(bytes);
  if (!decoded.ok) throw new Unreadable(decoded.reason === 'too-large' ? 'it has more than 64 million pixels.' : decoded.reason.startsWith('decode-failed') ? 'the file is damaged or not whole.' : 'the decoder of the app could not open it. Save it as a JPEG.');
  const { colorProfile, height, rgba, width } = decoded.source;
  return { name, data: encodeRgba8PngFastBytes({ width, height, data: rgba }), said: [`${name} was opened by the app: ${dimensionText(width, height)}, upright${colorProfile ? `, its colors brought from ${colorProfile} to sRGB` : ''}. Its place, date and camera are not handed on.`] };
};
const inSentence = (why: string): string => `${why[0]!.toLowerCase()}${why.slice(1)}`;
const listMaker: Maker = async (bytes, name, signal) => {
  const read = await readExcel(bytes, signal);
  if ('why' in read) throw new Unreadable(inSentence(read.why));
  const { columns, csv, notes, rows, sheet, without } = read;
  return { name: `${name}.csv`, data: csv, said: [[`${name} is read as a table: its first sheet, “${sheet}”, ${countNoun(rows, 'row')} and ${countNoun(columns, 'column')}, as Excel shows them.`, ...(without.length ? [`Not read: ${without.join('; ')}.`] : []), ...notes].join(' ')] };
};
const drawingMaker: Maker = async (bytes, name, signal) => {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const drawn = await drawSvg({ text: new TextDecoder(wide).decode(bytes), width: null }, signal);
  if ('why' in drawn) throw new Unreadable(inSentence(drawn.why));
  return { name, data: drawn.clean, said: drawn.notes.map((one) => `${name}: ${one}`) };
};
function makerOf(path: string): Maker | null {
  if (EXCEL.test(path)) return listMaker;
  if (DESK_TAKES.beside.test(path)) return drawingMaker;
  // By what is in it: an iPhone photo is often named .jpg on its way, and a JPEG .heic.
  const head = DESK_TAKES.photo.test(path) ? headOf(path) : null;
  return head && (sniffHeic(head) || (/\.hei[cf]$/iu.test(path) && sniffFormat(head) === null && !isTiffSignature(head))) ? photoMaker : null;
}

/** `kept`: a folder where what was made stays, so that the next run over the same files has it at once. `said`: for the person, and of a file that was made before nothing again. */
export async function readableFiles(paths: readonly string[], kept: string, signal: AbortSignal): Promise<{ readonly files: readonly ReadableFile[]; readonly said: readonly string[] }> {
  const files: ReadableFile[] = [], said: string[] = [], photos: string[] = [], names = new Set(paths.map((path) => basename(path).toLowerCase()));
  for (const from of paths) {
    signal.throwIfAborted();
    // The name is said in the terminal, too.
    const name = oneLine(basename(from));
    // Excel lays it beside a list that is open.
    if (name.startsWith('~$')) { files.push({ from, path: null }); continue; }
    try {
      accessSync(from, constants.R_OK);
      const maker = makerOf(from);
      const why = LAYERED_FILE.test(from) ? await whyNotLayered(from) : null;
      if (why) throw new Unreadable(why);
      if (!maker) { files.push({ from, path: from }); continue; }
      if (statSync(from).size > MOST_BYTES) throw new Unreadable('it is larger than 200 MB.');
      const bytes = new Uint8Array(readFileSync(from)), home = join(kept, createHash('sha256').update(JSON.stringify([MADE, name, Intl.DateTimeFormat().resolvedOptions().locale])).update(bytes).digest('hex').slice(0, 24)), record = join(home, 'made.json');
      let made: Kept | null = null;
      try { made = JSON.parse(readFileSync(record, 'utf8')) as Kept; } catch { /* Not made yet. */ }
      if (!made || !existsSync(join(home, made.name))) {
        const fresh = await maker(bytes, name, signal);
        made = { name: fresh.name === name ? name : freeName(fresh.name, (one) => names.has(one.toLowerCase())) };
        mkdirSync(home, { recursive: true });
        writeFileSync(join(home, made.name), fresh.data);
        writeFileSync(record, JSON.stringify(made));
        if (maker === photoMaker) photos.push(name);
        if (maker !== photoMaker || photos.length <= EACH) said.push(...fresh.said);
      }
      files.push({ from, path: join(home, made.name) });
    } catch (error) {
      if (signal.aborted) throw error;
      files.push({ from, path: null });
      const shut = whyShut(error), why = error instanceof Unreadable ? error.message : shut ? inSentence(shut) : 'the part of the app that opens such files did not start.';
      said.push(`${name} was left out: ${why}`);
    }
  }
  if (photos.length > EACH) said.push(`${countNoun(photos.length - EACH, 'more iPhone photo')} ${photos.length === EACH + 1 ? 'was' : 'were'} opened in the same way.`);
  return { files, said };
}
