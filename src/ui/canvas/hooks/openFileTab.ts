import { useEditorStore } from '@/state/editorStore';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { savedRevertFileFor } from './savedRevertSource';

/** The handle each non-project file was opened with, only to recognise that file again. Never a place Save may write. */
const openedImageHandles = new WeakMap<File, FileSystemFileHandle>();

export function rememberOpenedFileHandle(file: File, handle: FileSystemFileHandle): void {
  openedImageHandles.set(file, handle);
}

/** Files the Mac app handed over from Finder. They come whole, without a handle to recognise them by. */
const filesFromFinder = new WeakSet<File>();

export function rememberFileFromFinder(file: File): void {
  filesFromFinder.add(file);
}

async function holdTheSame(a: File, b: File): Promise<boolean> {
  if (a.name !== b.name || a.size !== b.size) return false;
  const [left, right] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((bytes) => new Uint8Array(bytes));
  return left!.every((byte, index) => byte === right![index]);
}

/**
 * The tab that already shows this very file, or null when a new tab is right: another file, a file changed on disk
 * since the tab read or wrote it, a project's photo (its edits belong to the project), or a browser that cannot tell.
 * A file from Finder has no handle, so its name and its bytes are compared.
 */
export async function findTabShowingFile(
  file: File,
  handle: FileSystemFileHandle | null | undefined,
  tabs: readonly DocumentTabSession[],
  activeTabId: string,
  projectFileHandles: ReadonlyMap<string, FileSystemFileHandle>,
  isProjectPhoto: (documentId: string) => boolean,
): Promise<string | null> {
  if (handle ? typeof handle.isSameEntry !== 'function' : !filesFromFinder.has(file)) return null;
  const activeFirst = [...tabs].sort((left, right) => Number(right.id === activeTabId) - Number(left.id === activeTabId));
  for (const tab of activeFirst) {
    const document = tab.id === activeTabId ? useEditorStore.getState().document : tab.session?.document;
    if (!document || isProjectPhoto(document.id)) continue;
    const known = savedRevertFileFor(document.id);
    if (!known) continue;
    if (!handle) {
      if (!projectFileHandles.has(tab.id) && filesFromFinder.has(known.file) && await holdTheSame(known.file, file).catch(() => false)) return tab.id;
      continue;
    }
    if (known.file.size !== file.size || known.file.lastModified !== file.lastModified) continue;
    // A tab saved to a project file shows that file now, no longer the image it was opened from.
    const shown = projectFileHandles.get(tab.id) ?? (known.kind === 'project' ? undefined : openedImageHandles.get(known.file));
    try {
      if (shown && (shown === handle || await handle.isSameEntry(shown))) return tab.id;
    } catch { /* Cannot tell: open it as a file of its own. */ }
  }
  return null;
}
