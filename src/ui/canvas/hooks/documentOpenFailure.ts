import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { graphicsMemorySentence } from '@/state/graphicsMemoryNotice';
import { PhotoshopSupportUnavailableError } from '@/lib/project/photoshopLoader';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import { FileOpenRefusal } from './fileOpenRefusal';
import type { SizeRefusal } from '@/ui/dialogs/oversizedFileCopy';
import { isUnreadableRawTiff } from '@/lib/image/rawTiff';
import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { graphicsMemoryNotice } from '@/state/graphicsMemoryNotice';
import { openDecodeFailureMessage, openDecodeReason, type OpenFailureReason } from './openImportCopy';
import { DOCUMENT_IO_ERROR_COPY as IO_COPY } from './documentIoErrorCopy';

// Why a file did not open or could not be placed, and the words for it. Used by `useDocumentIO.ts`.

/** Reported to a batch collector for a file no open route accepts. */
export class UnsupportedOpenFile extends Error {}

/** A layered document sent to Place: it opens in its own tab, never as one layer. */
export class LayeredPlaceRefusal extends Error {}

/**
 * A decode worker that went silent settles with `ImageDecodeStalledError`. Matched by
 * name: a static import of the decode client would pull it into this boot chunk.
 */
function isStalledDecode(error: unknown): error is Error & { readonly fileName: string } {
  return error instanceof Error && error.name === 'ImageDecodeStalledError' && typeof (error as { fileName?: unknown }).fileName === 'string';
}

/** A multi-file Place stops when its document is closed or replaced, has an edit open, or its step is undone; name what was left out. */
export function placeBatchStoppedMessage(names: readonly string[], editOpen: boolean, undone = false): string {
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` and ${(names.length - 3).toString()} more` : '';
  const because = undone ? 'you pressed Undo' : editOpen ? 'an edit on the photo is still open' : 'the document changed';
  return `${names.length.toString()} ${names.length === 1 ? 'file was' : 'files were'} not placed because ${because}: ${shown}${more}.${editOpen ? ' Finish or cancel the edit, then try again.' : ''}`;
}

/** A file refused only for its size, which `openOversizedCopy` may still open in part. By name, like the one above. */
export function sizeRefusal(error: unknown): SizeRefusal | null {
  return error instanceof Error && error.name === 'ArchiveLimitError' && (error as Error & SizeRefusal).code !== 'entry-count-limit'
    ? error as Error & SizeRefusal
    : null;
}

export function openFailureReason(error: unknown, fileName: string): OpenFailureReason {
  if (error instanceof FileOpenRefusal && error.reason) return error.reason;
  if (sizeRefusal(error)) return 'oversized';
  if (error instanceof UnsupportedOpenFile) return 'unsupported';
  if (error instanceof LayeredPlaceRefusal) return 'layered';
  if (isStalledDecode(error)) return 'stalled';
  if (error instanceof TextureLimitError || error instanceof TextureRefusedError) return 'too-large';
  const decodeReason = openDecodeReason(error, fileName);
  return decodeReason === 'tiff-layout' ? 'unsupported' : decodeReason ?? 'damaged';
}

/** Refuses a camera RAW before a decoder can open the thumbnail in it as the photo. */
export async function refuseCameraRaw(file: File): Promise<void> {
  if (await isUnreadableRawTiff(file)) throw new FileOpenRefusal(openDecodeFailureMessage('raw', file.name), 'raw');
}

/** `error` as a refusal that says what is wrong with the file, read from its bytes; `error` itself when that cannot load. */
export function explainedFailure(file: File, error: unknown): Promise<unknown> {
  return import('@/lib/image/openDiagnosis')
    .then((diagnosis) => diagnosis.diagnoseImageFailure(file, error))
    .then((problem) => new FileOpenRefusal(problem.message, problem.reason), () => error);
}

/** Runs one image decode; a failure with no plain reason of its own is explained from the file's bytes. */
export async function decodeOrExplain<T>(file: File, decode: () => Promise<T>): Promise<T> {
  try {
    return await decode();
  } catch (error) {
    if (error instanceof TextureLimitError || error instanceof FileOpenRefusal || isStalledDecode(error) || openDecodeReason(error, file.name)) throw error;
    throw await explainedFailure(file, error);
  }
}

/** What the browser's own decode left out (later frames, exact CMYK colors), beside the notes the open already has. */
export function readOpenedImageNotes(file: File): Promise<string[]> {
  return import('@/lib/image/openDiagnosis').then((diagnosis) => diagnosis.openedImageNotes(file), () => []);
}

export function joinNotes(warning: string | null, notes: readonly string[]): string | null {
  return [warning, ...notes].filter(Boolean).join(' ') || null;
}

export function fileOpenFailure(error: unknown, fallback: string, fileName?: string): string {
  if (isStalledDecode(error)) return IO_COPY.openStalled(error.fileName);
  if (error instanceof PhotoshopSupportUnavailableError) return photoshopSupportCopy.unavailable;
  if (error instanceof TextureLimitError || error instanceof FileOpenRefusal) return error.message;
  if (error instanceof TextureRefusedError) return graphicsMemorySentence('other');
  const decodeReason = openDecodeReason(error, fileName);
  return decodeReason ? openDecodeFailureMessage(decodeReason, fileName) : graphicsMemoryNotice(error, 'other')?.message ?? fallback;
}
