/** What a program is handed of the chosen files, and its results that are no layers: named by `ProgramBoxResults`, never like a file that was handed in, and saved by a press. */
import { leftAlone } from '@/lib/automation/programBox/manyNames';
import { PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxGiven, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { decodeBlobToImageData, type ExportFormat } from '@/lib/export/exportFormats';
import { loadImageElement } from '@/lib/export/browserRaster';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { saveToDownloads } from '@/lib/export/saveToDownloads';

export const PROGRAM_BOX_FILES = '.psd,.psb,.png,.jpg,.jpeg,.webp,.csv,.txt';
export const isPhotoFile = ({ name }: File): boolean => /\.(?:png|jpe?g|webp)$/iu.test(name);

/**
 * The chosen files, each under a name of its own: two folders can each hold a photo.jpg, and a program knows a file by its name
 * alone. Names that differ in capitals only are one name on a Mac. `renamed`: those that have another name here.
 */
export function namedApart(files: readonly File[]): { readonly files: readonly File[]; readonly renamed: readonly string[] } {
  const key = (name: string): string => name.normalize('NFC').toLowerCase(), chosen = new Set(files.map(({ name }) => key(name))), taken = new Set<string>(), renamed: string[] = [];
  const apart = files.map((file) => {
    let { name } = file;
    if (taken.has(key(name))) {
      const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
      for (let count = 2; taken.has(key(name)) || chosen.has(key(name)); count += 1) name = `${stem} (${String(count)})${ending}`;
      renamed.push(name);
    }
    taken.add(key(name));
    return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
  });
  return { files: apart, renamed };
}

/** Throws when a photo has more pixels than the box takes. It is asked before any is decoded: a small file can say that it is 30,000 by 30,000, and the app's own memory has no guard. */
async function checkSize(file: File): Promise<void> {
  const { naturalHeight: height, naturalWidth: width } = await loadImageElement(file), { edge, pixels } = PROGRAM_BOX_LIMITS;
  if (width > edge || height > edge || width * height > pixels) throw new RangeError('This photo is too large.');
}

/** Photos go in as upright sRGB pixels, all else as its bytes. Null when the file cannot be read, or is too large. */
export async function readForProgram(file: File): Promise<ProgramBoxGiven | null> {
  if (file.size > PROGRAM_BOX_LIMITS.itemBytes) return null;
  if (!isPhotoFile(file)) return { bytes: new Uint8Array(await file.arrayBuffer()) };
  try {
    await checkSize(file);
    const { data, height, width } = await decodeBlobToImageData(file);
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch { return null; }
}

let decoding: Promise<unknown> = Promise.resolve();
/** A chosen photo for a small view. One after the other: a whole photo is decoded for it, and forty at once would fill the memory. */
export function smallPhoto(file: File): Promise<ImageBitmap> {
  const mine = decoding.then(async () => { await checkSize(file); return createImageBitmap(file, { imageOrientation: 'from-image' }); });
  decoding = mine.catch(() => undefined);
  return mine;
}

const FORMATS: Readonly<Record<string, ExportFormat>> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', tif: 'tiff', tiff: 'tiff' };

/** A press saves files, not folders: the folder a program named stands at the front, so that what it sorted stays together. */
export const inFolder = ({ name }: ProgramBoxResult): boolean => name.includes('/');
const nameInDownloads = ({ name }: ProgramBoxResult): string => name.split('/').join(' - ');

/** Settles when the file lies in Downloads; throws words for the person when it does not. `given` finds the file behind a new name. */
async function saveResult(result: ProgramBoxResult, given: (name: string) => File | undefined): Promise<void> {
  if (result.kind === 'layer') return;
  const name = nameInDownloads(result), format = FORMATS[/[^.]*$/u.exec(name)![0].toLowerCase()];
  if (result.kind === 'move') { const file = given(result.from); if (file) await saveToDownloads(file, name); }
  else if (result.kind === 'picture') await saveToDownloads(await encodeInWorker({ width: result.width, height: result.height, data: result.bytes }, { format: format ?? 'png', quality: (result.quality ?? 92) / 100 }), name);
  else await saveToDownloads(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), name);
}

/** One after the other, so that many files are never encoded and held at once. */
export async function saveResults(results: readonly ProgramBoxResult[], given: (name: string) => File | undefined, onFile: (at: number) => void): Promise<void> {
  for (const [at, result] of results.entries()) { onFile(at); await saveResult(result, given); }
}

export function nameOfResult(result: ProgramBoxResult): string {
  if (result.kind === 'move') return `${result.from} as ${result.name}`;
  return result.kind === 'layer' || result.kind === 'picture' ? `${result.name}, ${String(result.width)} × ${String(result.height)}` : result.name;
}

/** What a person must know about the changed copies: the same sentence for many files is said once. */
export function notesOf(results: readonly ProgramBoxResult[]): string[] {
  const files = new Map<string, string[]>();
  for (const one of results) if (one.kind === 'photoshop') for (const note of one.notes) files.set(note, [...files.get(note) ?? [], one.name]);
  return [...files].map(([note, names]) => `${names.length > 1 ? `${names[0]!} and ${String(names.length - 1)} more` : names[0]!}: ${note}`);
}

/** A program ends at the first file nobody can read. The others still get theirs: it runs again without that one, and `recordOf` names it. */
export async function leavingOutUnread<T>(names: readonly string[], unread: ReadonlySet<string>, run: (names: readonly string[]) => Promise<T>): Promise<T> {
  for (let left = names; ;) {
    try { return await run(left); }
    catch (error) {
      const readable = left.filter(name => !unread.has(name));
      if (!(error instanceof ProgramBoxError) || error.code !== 'program' || readable.length === left.length || readable.length === 0) throw error;
      left = readable;
    }
  }
}

/** What happened, from the app's own record and not from the program's words: what it made, and which files it never looked at. */
export function recordOf(over: readonly File[], looked: ReadonlySet<string>, unread: ReadonlySet<string>, results: readonly ProgramBoxResult[], say = ''): string[] {
  const some = (names: readonly string[]): string => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${String(names.length - 3)} more` : ''}`;
  const made = results.filter(({ kind }) => kind !== 'layer').length, moved = new Set(results.flatMap(one => (one.kind === 'move' ? [one.from] : []))), left = over.map(({ name }) => name).filter(name => !looked.has(name) && !moved.has(name));
  const alone = leftAlone(over.map(({ name }) => name), results, say);
  return [
    ...(alone ? [alone] : []),
    ...(over.length > 0 && made > 0 ? [`${made === 1 ? 'One new file' : `${String(made)} new files`}. The files you chose are as they were.`] : []),
    ...(over.length > 0 && looked.size > 0 && left.length > 0 ? [`Not looked at: ${some(left)}.`] : []),
    ...(unread.size > 0 ? [`Could not be read and left out: ${some([...unread])}.`] : []),
  ];
}
