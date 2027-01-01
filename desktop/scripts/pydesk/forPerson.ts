/**
 * What a program made, on its way to the person. Nothing of its bytes goes along: a picture is decoded here, outside of the program's process and by none of its code, and written anew from its pixels; a layered file from
 * its layers; a table or a text from its letters. So no second file behind a picture, no profile or note made to harm the program that opens it, and no cell that a spreadsheet would run.
 */
import { readFile, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { writeLayeredAnew } from './anewLayered';
import { NotForPerson, writeBytes, writePictureAnew } from './anewPicture';
import { MOST_FILES, MOST_HANDED } from './deskLimits';
import { takePlain, toldName } from './plainFiles';

const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, LAYERED = /\.ps[db]$/iu, WORDS = /\.(?:csv|tsv|txt|json|md)$/iu, TABLE = /\.[ct]sv$/iu;
const mostOf = (name: string): number => (PICTURE.test(name) ? MOST_HANDED.picture : LAYERED.test(name) ? MOST_HANDED.layered : MOST_HANDED.words);
const KINDS = 'PNG, JPEG, WebP and TIFF pictures, layered files (.psd, .psb), and tables and texts (.csv, .tsv, .txt, .json, .md)';
/**
 * 31 December 2026: kinds that stay behind, for the app has nothing that writes them anew, and as they are they can do more than show a picture.
 * A PDF can hold scripts, other files and orders to open a page; an SVG and an HTML page are programs of the browser that opens them. A GIF or an AVIF only shows pictures, but it is read by the program that opens it, and the app's side has no reader for it.
 * What still goes, for the wishes that lead there: a price list as PNG or as a layered file with its words as text, a logo as PNG with a clear ground, a table for a shop page as .csv, a short film of three pictures as three PNGs.
 * What it would take: for PDF and GIF a writer of the app's own around pictures that were written anew (one page or one frame each), for AVIF a reader that runs without a browser; for SVG and HTML there is none that is safe and keeps them what they are.
 */
const INSTEAD: readonly (readonly [RegExp, string])[] = [[/\.pdf$/iu, 'a PDF can hold more than its pages, and the app cannot write one anew yet: save each page as .png, or as a .psd with cg.doc'], [/\.(?:svg|html?)$/iu, 'it is a small program for a browser: save it as a .png picture'], [/\.(?:gif|avif|heic|bmp)$/iu, 'the app cannot write this kind of picture anew: save it as .png or .jpg, and an animation as one picture for each step']];
const whyNamed = (name: string): string => INSTEAD.find(([kind]) => kind.test(name))?.[1] ?? 'it is of another kind';
const whyNot = (name: string): string | null => (isNamedForPerson(name) ? null : whyNamed(name));

/** Whether its name lets a file of a program go to the person at all. What is in it has to agree. */
export const isNamedForPerson = (name: string): boolean => toldName(name) === name && (PICTURE.test(name) || LAYERED.test(name) || WORDS.test(name));
/** Why a file that a program hands over can never go to the person, as far as its name and size say: told at once, while whoever wrote the program can still make another one. */
export const takeHanded = async (from: string, to: string, signal?: AbortSignal): Promise<string | null> => whyNot(from.slice(from.lastIndexOf('/') + 1)) ?? takePlain(from, to, { most: mostOf(from), signal });
/** As it is told to the person, on one line each. */
export const stayedFor = (name: string, why: string): string => `${toldName(name)} (${why})`;
/** By the code of the error, for the person. */
export const whyUnwritten = (code: unknown): string => (code === 'ENOSPC' || code === 'EDQUOT' ? 'this Mac has no room left on its disk' : code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? 'nothing may be written there' : 'they could not be written');
/** That there are still others, for the person. */
export const tooMany = (many: number): readonly string[] => (many > MOST_FILES ? [`${many - MOST_FILES} of the ${many} files that it made, for ${MOST_FILES} is the most at once`] : []);
const listed = (all: readonly string[]): string => `${all.slice(0, 20).join('; ')}${all.length > 20 ? `; and ${all.length - 20} more` : ''}`;
export const saidStayed = (stayed: readonly string[], work: string): string => `Not handed over: ${listed(stayed)}. You get ${KINDS}. What stayed lies in ${work}`;
/** For whoever wrote the program, and for the person where nobody writes it again. */
export const noFile = (stayed: readonly string[]): string => `cg.finish handed over no file that can go to the person.${stayed.length ? ` ${listed(stayed)}. What can: ${KINDS}.` : ''}`;
export const saidChanged = (changed: readonly string[]): string => `Not quite as the program made them: ${listed(changed)}`;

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

async function writeWords(path: string): Promise<readonly string[]> {
  const bytes = await readFile(path);
  if (bytes.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 || byte === 127)) throw new NotForPerson('it is no plain text');
  if (!TABLE.test(path)) return [];
  // Letters that are no UTF-8 stay the bytes they were.
  let code: 'utf8' | 'latin1' = 'utf8', text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { code = 'latin1'; text = bytes.toString('latin1'); }
  const mark = text.startsWith('\uFEFF') ? '\uFEFF' : '', { cells, text: safe } = withoutFormulas(text.slice(mark.length));
  if (!cells) return [];
  await writeBytes(path, Buffer.from(mark + safe, code));
  return [`an apostrophe stands before ${cells} cell${cells === 1 ? '' : 's'}, or a spreadsheet would run ${cells === 1 ? 'it' : 'them'} as a formula`];
}

/** From here a file is much larger than it was made: a page that may have so many KB no longer holds it. */
const GREW = 1.25, inKb = (bytes: number): number => Math.round(bytes / 1000);
/** Takes a file of a program for the person: why not, or what of it is other than the program made it. */
export async function takeForPerson(from: string, to: string, signal?: AbortSignal): Promise<{ readonly why: string } | { readonly changed: readonly string[] }> {
  const why = whyNot(from.slice(from.lastIndexOf('/') + 1)) ?? await takePlain(from, to, { most: mostOf(from), signal });
  if (why !== null) return { why };
  try {
    signal?.throwIfAborted();
    const { size: was } = await stat(to);
    const changed = PICTURE.test(from) ? await writePictureAnew(to, extname(from).toLowerCase(), signal) : LAYERED.test(from) ? await writeLayeredAnew(to, /b$/iu.test(from), signal) : await writeWords(to);
    signal?.throwIfAborted();
    const { size: is } = await stat(to);
    return { changed: is > was * GREW && is - was > 50_000 ? [...changed, `it grew from ${inKb(was)} to ${inKb(is)} KB`] : changed };
  } catch (error) { await rm(to, { force: true }); if (error instanceof NotForPerson) return { why: error.message }; throw error; }
}

interface Saved { readonly taken: readonly string[]; readonly stayed: readonly string[]; readonly changed: readonly string[] }
/** Writes what a program saved anew where the person gets it from: each file by where it lies and the name that it is to have. What may not go to a person, or cannot be written anew, stays where it is and takes no other with it. */
export async function takeSaved(files: readonly (readonly [from: string, name: string])[], to: string, signal?: AbortSignal): Promise<Saved> {
  const taken: string[] = [], stayed: string[] = [], changed: string[] = [], waiting = files.entries(), all: Awaited<ReturnType<typeof takeForPerson>>[] = [];
  // Three side by side: the packing of each works beside the others, and more of them would fill the memory. Layered files wait for each other (anewLayered.ts).
  await Promise.all([1, 2, 3].map(async () => { for (const [n, [from, name]] of waiting) all[n] = await takeForPerson(from, join(to, name), signal); }));
  for (const [n, [, name]] of files.entries()) {
    const one = all[n]!;
    if ('why' in one) { stayed.push(stayedFor(name, one.why)); continue; }
    taken.push(name);
    if (one.changed.length) changed.push(stayedFor(name, one.changed.join(', ')));
  }
  return { taken, stayed, changed };
}
