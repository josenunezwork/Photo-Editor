import { pngWithAiMark } from '@/lib/layer/aiMark';
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentFolderSource, LibraryDocumentHandleSource, LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { isLinkedFileUnproven, readLinkedFile } from '@/lib/library/linkedSource';
import { projectEditorSession, projectSessionHasUnsavedEdit } from './projectEditorSession';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

export interface ProjectEditExportOptions {
  /**
   * Hands over the linked file's own bytes, with any place and camera details in them. Only for a caller that makes
   * its own new file from the pixels, as Ask does, or whose choice tells the person that these details stay in.
   */
  readonly untouched?: true;
}

const SOURCE_EXTENSION = /\.(?:png|jpe?g|webp|avif|tiff?|bmp|heic|heif|gif|svg|psd|xcf|gimpshop|dng|cr2|cr3|nef|arw|orf|rw2|raf|pef|srw)$/i;

/** One linked file through the same export as Export Photos: made new from the pixels, so no place, camera, owner or date leaves. */
async function withoutSourceDetails(ref: LibraryDocumentRef, source: ProjectExportOriginalSource, file: File): Promise<File> {
  const [{ exportConfiguredProjectPhotoDetailed }, { DEFAULT_BATCH_EXPORT_SETTINGS }] = await Promise.all([
    import('./batch-export-review-lazy/convertBatchExportFile'), import('@/lib/library/batchExportSettings')]);
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  // Any other kind (TIFF, HEIC, RAW, layered files) leaves as PNG, which loses none of its pixels.
  const format = head.startsWith('\xff\xd8\xff') ? 'jpeg' : head.startsWith('RIFF') && head.endsWith('WEBP') ? 'webp' : 'png';
  const name = `${file.name.trim().replace(SOURCE_EXTENSION, '') || 'Untitled'}.${format === 'jpeg' ? /\.jpeg$/i.test(file.name) ? 'jpeg' : 'jpg' : format}`;
  const made = await exportConfiguredProjectPhotoDetailed({ ...ref, source }, name,
    { ...DEFAULT_BATCH_EXPORT_SETTINGS, format, quality: 92 }, async () => file);
  if (!made) throw new Error(COPY.changed);
  return made.file;
}

/** A photo edited before the app kept fingerprints gets one from the first file that passed for its own. */
async function keepFirstFingerprint(ref: LibraryDocumentRef, file: File, isDated: boolean): Promise<void> {
  if (!isLinkedFileUnproven(ref)) return;
  await import('./replaced-files-lazy/keepLinkedFileFacts').then(({ keepFingerprint }) => keepFingerprint(ref, file, isDated)).catch(() => undefined);
}

export async function readProjectExportOriginal(handle: FileSystemFileHandle, ref: LibraryDocumentRef): Promise<File> {
  const read = await readLinkedFile({ kind: 'handle', handle }, { mustBe: ref, prompt: true });
  if (read.ok) {
    await keepFirstFingerprint(ref, read.file, true);
    return read.file;
  }
  if (read.reason === 'denied') throw new Error(COPY.exportReadDenied);
  throw 'error' in read ? read.error : new Error(COPY.exportReadDenied);
}

/** The file Export "Originals" reads: a browser file handle or a desktop folder-grant file. */
export type ProjectExportOriginalSource = LibraryDocumentHandleSource | LibraryDocumentFolderSource;

/**
 * The current linked source (handle or folder file), else the retained `originalHandle` or `originalFolder` while the photo was
 * never replaced (epoch 0). A ref holding both retained links reads the handle, as before.
 */
export function projectExportOriginalSource(ref: LibraryDocumentRef): ProjectExportOriginalSource | undefined {
  if (ref.source.kind === 'handle' || ref.source.kind === 'folder') return ref.source;
  if (photoReplacementEpoch(ref) !== 0) return undefined;
  if (ref.originalHandle) return { kind: 'handle', handle: ref.originalHandle };
  return ref.originalFolder ? { kind: 'folder', grantId: ref.originalFolder.grantId, path: ref.originalFolder.path } : undefined;
}

/**
 * Reads an Export "Originals" source. A handle reads exactly as `readProjectExportOriginal`.
 * A folder file the shell refused or whose grant is gone raises the same copy as a denied
 * handle; a file gone from its folder rejects with the reader's DOMException.
 */
export async function readProjectExportOriginalSource(source: ProjectExportOriginalSource, ref: LibraryDocumentRef): Promise<File> {
  if (source.kind === 'handle') return readProjectExportOriginal(source.handle, ref);
  const read = await readLinkedFile(source, { mustBe: ref, prompt: true });
  if (read.ok) {
    await keepFirstFingerprint(ref, read.file, false);
    return read.file;
  }
  if (read.reason === 'missing' || read.reason === 'replaced') throw read.error;
  throw new Error(COPY.exportReadDenied);
}

/**
 * True when a project photo has both an exportable original and a distinct
 * edited appearance: an active retained original file, or an unsaved edit in an
 * open tab. A replaced photo's retained `originalHandle` or `originalFolder` points
 * at the pre-replace file, so Export "Originals" uses the current head's source
 * instead of that superseded handle.
 */
export function projectDocumentHasEdits(
  ref: LibraryDocumentRef,
  session: ReturnType<typeof projectEditorSession> | null = null,
): boolean {
  const hasActiveOriginal = Boolean(ref.originalHandle || ref.originalFolder) && photoReplacementEpoch(ref) === 0;
  return hasActiveOriginal || (session !== null && projectSessionHasUnsavedEdit(ref, session));
}

export async function projectEditExportFile(
  projectId: string,
  ref: LibraryDocumentRef,
  choice: 'edited' | 'originals',
  actions: CanvasActions,
  original: (ref: LibraryDocumentRef) => Promise<File | null>,
  options?: ProjectEditExportOptions,
): Promise<File | null> {
  if (choice === 'originals') {
    const source = projectExportOriginalSource(ref);
    if (!source) return original(ref);
    const file = await readProjectExportOriginalSource(source, ref);
    return options?.untouched ? file : withoutSourceDetails(ref, source, file);
  }
  const tabs = useDocumentTabsStore.getState();
  const session = projectEditorSession(projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (!session) {
    const file = await original(ref);
    if (!file) return null;
    return !options?.untouched && (ref.source.kind === 'handle' || ref.source.kind === 'folder') ? withoutSourceDetails(ref, ref.source, file) : file;
  }
  try {
    await actions.switchDocumentTab(session.tabId);
    if (useEditorStore.getState().document !== session.document) throw new Error(COPY.changed);
    const document = session.document;
    const snapshot = await actions.snapshotComposite({ documentId: document.id, expectedDocument: document, expectedRevision: document.revision,
      includeDataUrl: false, maxEdge: Math.max(document.width, document.height) });
    if (!snapshot || snapshot.width !== document.width || snapshot.height !== document.height) throw new Error(COPY.changed);
    return new File([await pngWithAiMark(snapshot.blob, document)], `${ref.title.replace(/\.[^.]+$/, '')}-edited.png`, { type: 'image/png' });
  } finally {
    if (tabs.activeTabId && useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabs.activeTabId)) await actions.switchDocumentTab(tabs.activeTabId);
  }
}
