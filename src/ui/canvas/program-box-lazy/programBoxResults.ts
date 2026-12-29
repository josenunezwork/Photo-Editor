/** What a program is handed of the chosen files, and its results that are no layers: named by `ProgramBoxResults`, never like a file that was handed in, and saved by a press. */
import { leftAlone } from '@/lib/automation/program/manyNames';
import { ProgramBoxError, type ProgramBoxGiven, type ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { decodeBlobToImageData, type ExportFormat } from '@/lib/export/exportFormats';
import { encodeInWorker } from '@/lib/export/encoderWorker';
import { saveToDownloads } from '@/lib/export/saveToDownloads';

export const PROGRAM_BOX_FILES = '.psd,.psb,.png,.jpg,.jpeg,.webp,.csv,.txt';
export const isPhotoFile = ({ name }: File): boolean => /\.(?:png|jpe?g|webp)$/iu.test(name);

/** Photos go in as upright sRGB pixels, all else as its bytes. Null when the file cannot be read. */
export async function readForProgram(file: File): Promise<ProgramBoxGiven | null> {
  if (!isPhotoFile(file)) return { bytes: new Uint8Array(await file.arrayBuffer()) };
  try {
    const { data, height, width } = await decodeBlobToImageData(file);
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch { return null; }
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
