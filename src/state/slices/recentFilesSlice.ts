import { clearRecentFiles as clearStoredRecentFiles, loadRecentFiles, rememberRecentFile, type RecentFileEntry, type RecentFileKind } from '@/lib/recent/recentFiles';
import { clearRecentAssets } from '@/lib/library/libraryDb';

type SetState = (partial: Partial<RecentFilesSliceState>) => void;

export interface RecentFilesSliceState {
  recentFiles: RecentFileEntry[];
}

export interface RecentFilesSlice {
  recentFiles: RecentFileEntry[];
  rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  clearRecentFiles: () => Promise<boolean>;
}

export interface RecentFilesSlicePorts {
  set: SetState;
}

export function createRecentFilesSlice(ports: RecentFilesSlicePorts): RecentFilesSlice {
  const { set } = ports;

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
  };
}
