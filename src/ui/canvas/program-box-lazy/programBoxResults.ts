/** What a program is handed of the chosen files, and its results that are no layers: named by `ProgramBoxResults`, never like a file that was handed in, and saved by a press. */
import { freeName, nameKey, oneLine } from '@/lib/automation/programBox/fileNames';
import { leftAlone, namesOf } from '@/lib/automation/programBox/manyNames';
import { PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxGiven, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { decodeBlobToImageData } from '@/lib/export/exportFormats';
import { loadImageElement } from '@/lib/export/browserRaster';
import { saveToDownloads } from '@/lib/export/saveToDownloads';
import { isTiffSignature } from '@/lib/image/openableImageFile';

import { fileOf } from './packedPictures';

export const PROGRAM_BOX_FILES = '.psd,.psb,.png,.jpg,.jpeg,.webp,.tif,.tiff,.csv,.txt';
export const isPhotoFile = ({ name }: File): boolean => /\.(?:png|jpe?g|webp|tiff?)$/iu.test(name);

/**
 * The chosen files, each under a name of its own: two folders can each hold a photo.jpg, and a program knows a file by its name
 * alone. Names that differ in capitals only are one name on a Mac. `renamed`: those that have another name here.
 */
export function namedApart(files: readonly File[]): { readonly files: readonly File[]; readonly renamed: readonly string[] } {
  const chosen = new Set(files.map(({ name }) => nameKey(name))), taken = new Set<string>(), renamed: string[] = [];
  const apart = files.map((file) => {
    let { name } = file;
    if (taken.has(nameKey(name))) { name = freeName(name, one => taken.has(nameKey(one)) || chosen.has(nameKey(one))); renamed.push(name); }
    taken.add(nameKey(name));
    return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
  });
  return { files: apart, renamed };
}

/** Throws when a photo has more pixels than the box takes. It is asked before any is decoded: a small file can say that it is 30,000 by 30,000, and the app's own memory has no guard. */
async function checkSize(file: File): Promise<void> {
  const { naturalHeight: height, naturalWidth: width } = await loadImageElement(file);
  checkPixels({ width, height });
}
function checkPixels({ height, width }: { readonly width: number; readonly height: number }): void {
  const { edge, pixels } = PROGRAM_BOX_LIMITS;
  if (width > edge || height > edge || width * height > pixels) throw new RangeError('This photo is too large.');
}

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Throws when it cannot be read, or has more pixels than the box takes. */
async function pixelsOf(file: File): Promise<Pixels> {
  if (isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) {
    // No page decodes a TIFF by itself.
    const { decodeTiff, readTiffDimensions } = await import('@/lib/image/tiffDecoder'), bytes = new Uint8Array(await file.arrayBuffer());
    checkPixels(readTiffDimensions(bytes));
    const { data, height, width } = decodeTiff(bytes);
    return { width, height, data };
  }
  await checkSize(file);
  const { data, height, width } = await decodeBlobToImageData(file);
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** Photos go in as upright sRGB pixels, all else as its bytes. Null when the file cannot be read, or is too large. */
export async function readForProgram(file: File): Promise<ProgramBoxGiven | null> {
  if (file.size > PROGRAM_BOX_LIMITS.itemBytes) return null;
  try { return isPhotoFile(file) ? await pixelsOf(file) : { bytes: new Uint8Array(await file.arrayBuffer()) }; } catch { return null; }
}

let decoding: Promise<unknown> = Promise.resolve();
/** A chosen photo for a small view. One after the other: a whole photo is decoded for it, and forty at once would fill the memory. */
export function smallPhoto(file: File): Promise<ImageBitmap> {
  const mine = decoding.then(async () => {
    if (/\.tiff?$/iu.test(file.name)) { const { data, height, width } = await pixelsOf(file); return createImageBitmap(new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), width, height)); }
    await checkSize(file);
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  });
  decoding = mine.catch(() => undefined);
  return mine;
}
/** A press saves files, not folders: the folder a program named stands at the front, so that what it sorted stays together. */
export const inFolder = ({ name }: ProgramBoxResult): boolean => name.includes('/');
/** A Mac takes 255 letters for one name; the folder in front may be too much for it. */
function nameInDownloads({ name }: ProgramBoxResult): string {
  const whole = name.split('/').join(' - '), ending = /\.[^.]{1,8}$/u.exec(whole)?.[0] ?? '';
  return whole.length <= 240 ? whole : `${whole.slice(0, 240 - ending.length).replace(/\p{Cs}$/u, '').trimEnd()}${ending}`;
}

/** Null for a layer, and for a new name whose file is gone. `given` finds the file behind a new name. */
function blobOf(result: ProgramBoxResult, given: (name: string) => File | undefined): Promise<Blob | null> {
  if (result.kind === 'picture') return fileOf(result);
  if (result.kind === 'move') return Promise.resolve(given(result.from) ?? null);
  return Promise.resolve(result.kind === 'layer' ? null : new Blob([result.packed?.file ?? result.bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
}

/**
 * One after the other, so that many files are never encoded and held at once. `onSaved` hears of each that lies in Downloads: a
 * second press goes on from there. When Downloads takes no more it stops and throws words for the person; a picture that cannot
 * be made into a file costs that one only, and is named at the end.
 */
export async function saveResults(results: readonly ProgramBoxResult[], given: (name: string) => File | undefined, onFile: (at: number) => void, onSaved: (result: ProgramBoxResult) => void = () => undefined, isOver: () => boolean = () => false): Promise<void> {
  const failed: string[] = [];
  for (const [at, result] of results.entries()) {
    if (isOver()) return;
    onFile(at);
    const blob = await blobOf(result, given).catch(() => null);
    if (blob === null) { if (result.kind !== 'layer') failed.push(result.name); continue; }
    await saveToDownloads(blob, nameInDownloads(result));
    onSaved(result);
  }
  if (failed.length > 0) throw new Error(`${namesOf(failed, 5)} could not be made into ${failed.length === 1 ? 'a file' : 'files'}.${failed.length < results.length ? ' All the others are in Downloads.' : ''}`);
}

export function nameOfResult(result: ProgramBoxResult): string {
  if (result.kind === 'move') return `${oneLine(result.from)} as ${result.name}`;
  return result.kind === 'layer' || result.kind === 'picture' ? `${result.name}, ${String(result.width)} × ${String(result.height)}` : result.name;
}

/** What a person must know about the changed copies: the same sentence for many files is said once. */
export function notesOf(results: readonly ProgramBoxResult[]): string[] {
  const files = new Map<string, string[]>();
  for (const one of results) if (one.kind === 'photoshop') for (const note of one.notes) files.set(note, [...files.get(note) ?? [], one.name]);
  return [...files].map(([note, names]) => `${names.length > 1 ? `${names[0]!} and ${String(names.length - 1)} more` : names[0]!}: ${note}`);
}

export interface LeavingOut {
  /** Reads the files nobody has looked at yet, so that all bad ones are known before the program begins again. Without it the program itself tries them. */
  readonly readRest?: (names: readonly string[]) => Promise<void>;
  /** The file the program had in hand when it stopped. */
  readonly suspect?: () => string | null;
  /** False while a model writes the program: a mistake goes back to it, and is not blamed on a file. */
  readonly searches?: boolean;
  /** What the program needs beside each file (`helpersIn`): never tried without, and no proof that it can do a file. */
  readonly helpers?: ReadonlySet<string>;
  readonly onLeaveOut?: (names: readonly string[]) => void;
  /** Hears of a file that can be read, but at which the program stops. */
  readonly onStoppedAt?: (name: string) => void;
}

/**
 * One bad file costs that file alone. A program ends at the first one that cannot be read, or that it cannot work on; it runs again
 * without it, and `recordOf` names it. After a bad one the rest is tried at once: ten bad ones among 400 are found in one
 * more round, and are not ten new beginnings. A file is to blame only when the program can do another one: a mistake in the
 * program stays its own.
 */
export async function leavingOutUnread<T>(names: readonly string[], unread: ReadonlySet<string>, run: (names: readonly string[]) => Promise<T>, { helpers = new Set(), onLeaveOut, onStoppedAt, readRest, searches = true, suspect }: LeavingOut = {}): Promise<T> {
  let left = names, hasWorked = false;
  const isMistake = (error: unknown): boolean => error instanceof ProgramBoxError && error.code === 'program';
  const stops = async (some: readonly string[]): Promise<boolean> => { try { await run(some); hasWorked ||= !some.every(name => helpers.has(name)); return false; } catch (error) { if (isMistake(error)) return true; throw error; } };
  const stopsAt = async (some: readonly string[]): Promise<boolean> => { const all = left.filter(name => some.includes(name) || helpers.has(name)); return await stops(some) && (all.length === some.length || all.length === left.length || await stops(all)); };
  /** The first bad one of some at which the program has just stopped; null when none of them is to blame. */
  const badIn = async (some: readonly string[]): Promise<string | null> => {
    const known = some.find(name => unread.has(name));
    if (known !== undefined || !searches) return known ?? null;
    const held = suspect?.() ?? null;
    let group = held !== null && some.length > 1 && some.includes(held) && await stopsAt([held]) ? [held] : some, isSure = group !== some || some.length === 1;
    while (group.length > 1) {
      const half = group.slice(0, Math.ceil(group.length / 2));
      isSure = await stopsAt(half);
      group = isSure ? half : group.slice(half.length);
    }
    const [bad] = group, other = left.find(name => name !== bad && !helpers.has(name));
    if (!isSure && !await stopsAt(group)) return null;
    if (!hasWorked && (other === undefined || await stopsAt([other]))) return null;
    onStoppedAt?.(bad!);
    return bad!;
  };
  const allBadIn = async (): Promise<ReadonlySet<string>> => {
    const bad = new Set<string>();
    for (let rest = left; rest.length > 0;) {
      const one = await badIn(rest);
      if (one === null) break;
      bad.add(one);
      rest = rest.slice(rest.indexOf(one) + 1);
      if (readRest && unread.has(one)) { await readRest(rest); break; }
      if (rest.length === 0 || !await stopsAt(rest)) break;
    }
    return new Set(left.filter(name => bad.has(name) || unread.has(name)));
  };
  for (;;) {
    try { return await run(left); }
    catch (error) {
      if (!isMistake(error) || left.length < 2) throw error;
      const bad = await allBadIn();
      if (bad.size === 0 || bad.size === left.length) throw error;
      onLeaveOut?.([...bad]);
      left = left.filter(name => !bad.has(name));
    }
  }
}

/** What happened, from the app's own record and not from the program's words: what it made, and which files it never looked at. */
export function recordOf(over: readonly File[], looked: ReadonlySet<string>, unread: ReadonlySet<string>, results: readonly ProgramBoxResult[], say = '', stoppedAt: ReadonlySet<string> = new Set()): string[] {
  const some = (names: readonly string[]): string => namesOf(names, 3);
  const made = results.filter(({ kind }) => kind !== 'layer').length, moved = new Set(results.flatMap(one => (one.kind === 'move' ? [one.from] : []))), left = over.map(({ name }) => name).filter(name => !looked.has(name) && !moved.has(name));
  const alone = leftAlone(over.map(({ name }) => name), results, say);
  return [
    ...(alone ? [alone] : []),
    ...(over.length > 0 && made > 0 ? [`${made === 1 ? 'One new file' : `${String(made)} new files`}. The files you chose are as they were.`] : []),
    ...(over.length > 0 && looked.size > 0 && left.length > 0 ? [`Not looked at: ${some(left)}.`] : []),
    ...(unread.size > 0 ? [`Could not be read and left out: ${namesOf([...unread], 20)}.`] : []),
    ...(stoppedAt.size > 0 ? [`Left out, because the program stops at ${stoppedAt.size === 1 ? 'it' : 'them'}: ${namesOf([...stoppedAt], 20)}.`] : []),
  ];
}
