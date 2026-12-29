/** What a program is handed of the chosen files, and its results that are no layers: named by `ProgramBoxResults`, never like a file that was handed in, and saved by a press. */
import type { ProgramBoxGiven, ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { decodeBlobToImageData, downloadBlob, type ExportFormat } from '@/lib/export/exportFormats';
import { encodeInWorker } from '@/lib/export/encoderWorker';

export const PROGRAM_BOX_FILES = '.psd,.psb,.png,.jpg,.jpeg,.webp,.csv,.txt';

/** Photos go in as upright sRGB pixels, all else as its bytes. Null when the file cannot be read. */
export async function readForProgram(file: File): Promise<ProgramBoxGiven | null> {
  if (!/\.(?:png|jpe?g|webp)$/iu.test(file.name)) return { bytes: new Uint8Array(await file.arrayBuffer()) };
  try {
    const { data, height, width } = await decodeBlobToImageData(file);
    return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch { return null; }
}

const FORMATS: Readonly<Record<string, ExportFormat>> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', tif: 'tiff', tiff: 'tiff' };

/** Under the last part of its name: a press saves one file, so a folder the program named is not made. `given` finds the file behind a new name. */
export async function saveResult(result: ProgramBoxResult, given: (name: string) => File | undefined): Promise<void> {
  if (result.kind === 'layer') return;
  const name = result.name.split('/').at(-1)!, format = FORMATS[/[^.]*$/u.exec(name)![0].toLowerCase()];
  if (result.kind === 'move') { const file = given(result.from); if (file) void downloadBlob(file, name); }
  else if (result.kind === 'picture') void downloadBlob(await encodeInWorker({ width: result.width, height: result.height, data: result.bytes }, { format: format ?? 'png', quality: (result.quality ?? 92) / 100 }), name);
  else void downloadBlob(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), name);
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
