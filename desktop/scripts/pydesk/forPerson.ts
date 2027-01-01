/**
 * What a program made, on its way to the person. Nothing of its bytes goes along: a picture is decoded here, outside of the program's process and by none of its code, and written anew from its pixels; a layered file from
 * its layers; a table or a text from its letters. So no second file behind a picture, no profile or note made to harm the program that opens it, and no cell that a spreadsheet would run.
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { Layer as PsdLayer, Psd } from 'ag-psd';

import { takePlain, toldName } from './plainFiles';

const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, LAYERED = /\.ps[db]$/iu, WORDS = /\.(?:csv|tsv|txt|json|md)$/iu, TABLE = /\.[ct]sv$/iu, MB = 1024 ** 2;
/**
 * 31 December 2026. All of a file is in the memory of the app while it is made anew, and without an end one of them could take all there is. They let through a poster of 64 megapixels as PNG (200 MB), a layered page of
 * 24 megapixels with ten full layers (900 MB), and a list of a million products (60 MB). How many pixels a picture may have is the limit of the app's own decoder, 64 million.
 */
const MOST = { picture: 400 * MB, layered: 1500 * MB, words: 100 * MB };
const KINDS = 'a PNG, JPEG, WebP or TIFF picture, a layered file (.psd, .psb), or a table or text (.csv, .tsv, .txt, .json, .md)';

/** Whether its name lets a file of a program go to the person at all. What is in it has to agree. */
export const isNamedForPerson = (name: string): boolean => toldName(name) === name && (PICTURE.test(name) || LAYERED.test(name) || WORDS.test(name));
/** As it is told to the person, on one line each. */
export const stayedFor = (name: string, why: string): string => `${toldName(name)} (${why})`;
const listed = (all: readonly string[]): string => `${all.slice(0, 5).join('; ')}${all.length > 5 ? `; and ${all.length - 5} more` : ''}`;
export const saidStayed = (stayed: readonly string[], work: string): string => `Not handed over, and left in its folder: ${listed(stayed)}. In ${work}`;
export const saidChanged = (changed: readonly string[]): string => `So that a spreadsheet takes them for words and runs none of them, an apostrophe was put before cells that begin like a formula: ${listed(changed)}`;

/** A number, a price, a date, a telephone number or a dash, also with a sign before it. */
const PLAIN = /^[+\-\uff0b\uff0d]?\s*(?:[€$£¥]\s*)?(?:\d[\d\s.,'’()/:-]*(?:[eE][+-]?\d+)?\s*(?:%|[€$£¥]|[a-zA-Z]{1,3})?|\(\d+\)[\d\s/-]+|[+\-\s]*)$/u;
const isRun = (cell: string): boolean => /^(?:[\t\r\n]|\s*[=@\uff1d\uff20])/u.test(cell) || /^\s*[+\-\uff0b\uff0d]/u.test(cell) && !PLAIN.test(cell.trim());
/** Cells end at a comma, a semicolon or a tab, whichever the table uses: a spreadsheet of another country may take the other one. */
export function withoutFormulas(text: string): { readonly text: string; readonly cells: number } {
  let out = '', cells = 0;
  const one = /("(?:[^"]|"")*(?:"|$))|([^,;\t\r\n"][^,;\t\r\n]*)|([,;\t\r\n])/gu;
  for (const [whole, quoted, plain] of text.matchAll(one)) {
    const cell = quoted === undefined ? plain : quoted.slice(1);
    if (cell !== undefined && isRun(quoted === undefined ? cell : cell.replace(/"$/u, ''))) { cells += 1; out += quoted === undefined ? `'${cell}` : `"'${cell}`; } else out += whole;
  }
  return { text: out, cells };
}

async function writeWords(path: string): Promise<number> {
  const bytes = await readFile(path);
  if (bytes.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 || byte === 127)) throw new NotForPerson('it is no plain text');
  if (!TABLE.test(path)) return 0;
  // Letters that are no UTF-8 stay the bytes they were.
  let code: 'utf8' | 'latin1' = 'utf8', text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { code = 'latin1'; text = bytes.toString('latin1'); }
  const mark = text.startsWith('\uFEFF') ? '\uFEFF' : '', { cells, text: safe } = withoutFormulas(text.slice(mark.length));
  if (cells) await writeBytes(path, Buffer.from(mark + safe, code));
  return cells;
}

/** Its words are told to the person and to whoever wrote the program. */
class NotForPerson extends Error {}
const writeBytes = (path: string, bytes: Uint8Array): Promise<void> => writeFile(path, bytes, { mode: 0o644 });

async function writePicture(path: string): Promise<void> {
  const { PNG } = await import('pngjs'), { loadHandImage, saveHandImage } = await import('../../../scripts/hand/io'), { srgbIccProfile } = await import('@/lib/export/srgbProfile'), { embedPngIccProfile } = await import('@/lib/export/metadata');
  let photo: ReturnType<typeof loadHandImage>['photo'];
  try { ({ photo } = loadHandImage(path)); } catch (error) { throw new NotForPerson(`it cannot be read as a picture: ${error instanceof Error ? error.message : String(error)}`); }
  const { data, height, width } = photo, colorProfile = srgbIccProfile();
  if (extname(path).toLowerCase() !== '.png') { await saveHandImage(path, width, height, data, { quality: 95, meta: { colorProfile, cameraData: null } }); return; }
  // zlib of Node, and one way of packing for all rows: a third of the time of the app's own writer, and as small.
  const picture = Object.assign(new PNG({ width, height }), { data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) });
  await writeBytes(path, await embedPngIccProfile(PNG.sync.write(picture, { deflateLevel: 3, filterType: 4 }), colorProfile, 'sRGB'));
}

/** Of a layer all that a person sees and can change. Left out are smart objects, which hold a file of their own, and every block that the reader only carries along. */
const KEPT = ['name', 'id', 'left', 'top', 'right', 'bottom', 'imageData', 'opacity', 'blendMode', 'hidden', 'clipping', 'opened', 'transparencyProtected', 'protected', 'layerColor', 'knockout', 'blendClippendElements', 'blendInteriorElements', 'sectionDivider',
  'mask', 'effects', 'text', 'adjustment', 'vectorFill', 'vectorStroke', 'vectorMask'] as const satisfies readonly (keyof PsdLayer)[];
const keptOf = (layer: PsdLayer): PsdLayer => ({ ...Object.fromEntries(KEPT.flatMap((name) => (layer[name] === undefined ? [] : [[name, layer[name]]]))), ...(layer.children ? { children: layer.children.map(keptOf) } : {}) });
async function writeLayered(path: string): Promise<void> {
  const { initializeCanvas, readPsd, writePsdUint8Array } = await import('ag-psd');
  initializeCanvas(() => { throw new Error('There is no canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }) as ImageData);
  let file: Psd;
  try { file = readPsd(await readFile(path), { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true }); } catch (error) { throw new NotForPerson(`it cannot be read as a layered file: ${error instanceof Error ? error.message : String(error)}`); }
  const { children = [], height, imageData, imageResources, width } = file, { resolutionInfo, versionInfo } = imageResources ?? {};
  await writeBytes(path, writePsdUint8Array({ width, height, children: children.map(keptOf), ...(imageData ? { imageData } : {}), imageResources: { ...(resolutionInfo ? { resolutionInfo } : {}), ...(versionInfo ? { versionInfo: { hasRealMergedData: versionInfo.hasRealMergedData, writerName: 'Creative Gates', readerName: 'Adobe Photoshop', fileVersion: 1 } } : {}) } }, { noBackground: true, psb: path.toLowerCase().endsWith('.psb') }));
}

/** Takes a file of a program for the person: why not, or in how many cells of a table an apostrophe stands now. */
export async function takeForPerson(from: string, to: string, signal?: AbortSignal): Promise<{ readonly why: string } | { readonly cells: number }> {
  if (!isNamedForPerson(from.slice(from.lastIndexOf('/') + 1))) return { why: `it is not ${KINDS}` };
  const isPicture = PICTURE.test(from), most = isPicture ? MOST.picture : LAYERED.test(from) ? MOST.layered : MOST.words;
  const why = await takePlain(from, to, { most, signal });
  if (why !== null) return { why };
  try {
    signal?.throwIfAborted();
    if (isPicture) await writePicture(to); else if (LAYERED.test(from)) await writeLayered(to); else return { cells: await writeWords(to) };
    signal?.throwIfAborted();
    return { cells: 0 };
  } catch (error) { await rm(to, { force: true }); if (error instanceof NotForPerson) return { why: error.message }; throw error; }
}
