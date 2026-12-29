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

/** The app's own copy of an original lies under a made-up name (`importedOriginals.ts`); the photo's name is the one the person knows. */
function underPhotoName(file: File, title: string): File {
  const ending = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(\.[^.]*)?$/iu.exec(file.name);
  return ending ? new File([file], title + (ending[1] ?? ''), { type: file.type, lastModified: file.lastModified }) : file;
}

export async function openLinkedProjectPhoto(
  ref: LibraryDocumentRef,
  source: AnyLinkedSource,
  actions: Pick<CanvasActions, 'openFileByMode' | 'openLibrarySnapshotInTab'>,
  options: NonNullable<Parameters<CanvasActions['openFileByMode']>[2]> = {},
): Promise<LinkedPhotoOpenResult> {
  const keptCopy = ref.versions?.at(-1);
  const read = await readLinkedFileToOpen(source, linkedSourceName({ source }) ?? ref.title, keptCopy !== undefined);
  if (read.kind === 'cancelled') return { opened: false, onItsOwn: false };
  if (read.kind === 'kept-copy') {
    const result = await actions.openLibrarySnapshotInTab(keptCopy!.tileDocumentId, ref.title, { preserveHubOnOpen: options.preserveHubOnOpen });
    return { ...result, onItsOwn: true };
  }
  const isItsFile = read.isLinkedFile && await replacedFileError(ref, read.file, source) === null;
  const { opened } = await actions.openFileByMode(read.isLinkedFile ? underPhotoName(read.file, ref.title) : read.file, 'open', { checkOpenRasterAppearance: false, ...options }, read.handle);
  return { opened, onItsOwn: !isItsFile };
}
