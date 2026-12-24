/**
 * Remove from List in Open Recent. An entry is two halves, the localStorage MRU row and the IndexedDB side-table
 * record holding its thumbnail and re-grantable handle. The record goes first: a row left behind can be removed
 * again, while a record left behind keeps access to a file nothing on screen names. The person's file is untouched.
 */
import { deleteRecentAsset } from '@/lib/library/libraryDb';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { forgetRecentFile, isUnstoredRecentFile, loadRecentFiles } from '@/lib/recent/recentFiles';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

let fallbackQueue: Promise<unknown> = Promise.resolve();

/** One removal at a time: across tabs with Web Locks, within this tab without them. */
async function serialised(work: () => Promise<boolean>): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Partial<Navigator>).locks;
  if (locks) return await locks.request(scopedResourceName(PROCESS_RESOURCE_NAMES.recentFiles), work);
  const pending = fallbackQueue.then(work);
  fallbackQueue = pending.catch(() => undefined);
  return pending;
}

/** False means the entry is still listed and the person should be told; removing it again is safe. */
export async function removeRecentFile(id: string): Promise<boolean> {
  try {
    return await serialised(async () => {
      const timestamp = loadRecentFiles().find((entry) => entry.id === id)?.timestamp;
      if (!(await deleteRecentAsset(id))) return false;
      useLibraryStore.setState((state) => {
        const recentAssets = { ...state.recentAssets };
        delete recentAssets[id];
        return { recentAssets };
      });

      const stored = forgetRecentFile(id, timestamp);
      if (!stored) return false;
      // Entries the browser refused to store stay; ones another tab removed go.
      useEditorStore.setState((state) => {
        const storedIds = new Set(stored.map((entry) => entry.id));
        const sessionOnly = state.recentFiles.filter((entry) => entry.id !== id && !storedIds.has(entry.id) && isUnstoredRecentFile(entry.id));
        return { recentFiles: [...stored, ...sessionOnly].sort((a, b) => b.timestamp - a.timestamp) };
      });
      return true;
    });
  } catch {
    return false;
  }
}
