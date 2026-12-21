import { clearRecentFiles as clearStoredRecentFiles, forgetRecentFile, loadRecentFiles, rememberRecentFile, storeRecentFiles, type RecentFileEntry, type RecentFileKind } from '@/lib/recent/recent';
import { clearRecentAssets, deleteRecentAsset } from '@/lib/library/libraryDb';

type SetState = (partial: Partial<RecentFilesSliceState>) => void;

export interface RecentFilesSliceState {
  recentFiles: RecentFileEntry[];
}

export interface RecentFilesSlice {
  recentFiles: RecentFileEntry[];
  rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  clearRecentFiles: () => Promise<boolean>;
  /** Remove from List: drops one entry and deletes its saved file access. False keeps the entry. */
  removeRecentFile: (entry: Pick<RecentFileEntry, 'id'>) => Promise<boolean>;
}

export interface RecentFilesSlicePorts {
  set: SetState;
  /** The session list, which can hold entries the browser refused to store. */
  get?: () => RecentFilesSliceState;
}

export function createRecentFilesSlice(ports: RecentFilesSlicePorts): RecentFilesSlice {
  const { set, get } = ports;

  return {
    recentFiles: loadRecentFiles(),
    rememberRecentFile: (name, kind) => set({ recentFiles: rememberRecentFile({ name, kind }) }),
    clearRecentFiles: async () => {
      // The localStorage MRU and the `recentAssets` side table are two halves of
      // one list: clearing only the former leaves each entry's thumbnail and its
      // re-grantable FileSystemFileHandle behind, so "Clear Recent Files" would
      // silently keep a pointer to every file the user had opened. Clear that
      // durable half first: if IndexedDB cannot confirm the erase, retain the
      // visible MRU so the user can retry instead of reporting a false success.
      const clearedAssets = await clearRecentAssets();

      if (!clearedAssets) {
        return false;
      }

      if (!clearStoredRecentFiles()) {
        return false;
      }

      // The in-memory mirror of the side table holds the same thumbnails and
      // handles; drop it now rather than at the next reload. Dynamic import
      // keeps the library store out of this slice's static graph.
      const { useLibraryStore } = await import('@/state/libraryStore');
      useLibraryStore.setState({ recentAssets: {} });
      set({ recentFiles: [] });
      return true;
    },
    removeRecentFile: async (entry) => {
      // The shortened list is stored first: if the browser refuses it the row
      // would return on reload, so nothing is deleted. Then the saved file
      // access goes; if that fails the stored list is put back, so a row is
      // never hidden while its re-grantable handle stays behind.
      const stored = loadRecentFiles();
      const next = forgetRecentFile(entry.id, get?.().recentFiles ?? stored);
      if (!next) {
        return false;
      }

      if (!(await deleteRecentAsset(entry.id))) {
        storeRecentFiles(stored);
        return false;
      }

      const { useLibraryStore } = await import('@/state/libraryStore');
      const recentAssets = { ...useLibraryStore.getState().recentAssets };
      delete recentAssets[entry.id];
      useLibraryStore.setState({ recentAssets });
      set({ recentFiles: next });
      return true;
    },
  };
}
