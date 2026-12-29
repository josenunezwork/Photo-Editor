/** Opens a project photo that is still a linked file, with the ways on when the file cannot be read. */
import { readLinkedFileToOpen } from '@/lib/library/linkedFileToOpen';
import { linkedSourceName, replacedFileError, type AnyLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export interface LinkedPhotoOpenResult {
  readonly opened: boolean;
  readonly reason?: string;
  readonly failureReported?: boolean;
  /** A kept copy, another file chosen in place of a lost one, or one that replaced the photo's file on disk. The caller must not link it to the project photo: Save would replace that photo with it. */
  readonly onItsOwn: boolean;
}

/** Original files copied into browser storage (`bringBackProject`, `automationProjectOriginal`) are stored under a random UUID. */
const GENERATED_ORIGINAL_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[^.]+)?$/iu;

function fileForProjectPhoto(file: File, title: string): File {
  const match = GENERATED_ORIGINAL_NAME.exec(file.name);
  const trimmed = title.trim();
  if (!match || !trimmed) return file;
  const ending = match[1] ?? '';
  const name = ending && !trimmed.toLowerCase().endsWith(ending.toLowerCase()) ? `${trimmed}${ending}` : trimmed;
  return new File([file], name, { type: file.type, lastModified: file.lastModified });
}

export async function openLinkedProjectPhoto(
  ref: LibraryDocumentRef,
  source: AnyLinkedSource,
  actions: Pick<CanvasActions, 'openFileByMode' | 'openLibrarySnapshotInTab'>,
  options: NonNullable<Parameters<CanvasActions['openFileByMode']>[2]> = {},
): Promise<LinkedPhotoOpenResult> {
  const keptCopy = ref.versions?.at(-1);
  const rawName = linkedSourceName({ source });
  const displayName = rawName && !GENERATED_ORIGINAL_NAME.test(rawName) ? rawName : ref.title;
  const read = await readLinkedFileToOpen(source, displayName, keptCopy !== undefined);
  if (read.kind === 'cancelled') return { opened: false, onItsOwn: false };
  if (read.kind === 'kept-copy') {
    const result = await actions.openLibrarySnapshotInTab(keptCopy!.tileDocumentId, ref.title, { preserveHubOnOpen: options.preserveHubOnOpen });
    return { ...result, onItsOwn: true };
  }
  const isItsFile = read.isLinkedFile && await replacedFileError(ref, read.file, source) === null;
  const file = read.isLinkedFile ? fileForProjectPhoto(read.file, ref.title) : read.file;
  const { opened } = await actions.openFileByMode(file, 'open', { checkOpenRasterAppearance: false, ...options }, read.handle);
  return { opened, onItsOwn: !isItsFile };
}
