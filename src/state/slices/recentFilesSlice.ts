import { clearRecentFiles as clearStoredRecentFiles, loadRecentFiles, rememberRecentFile, type RecentFileEntry, type RecentFileKind } from '@/lib/recent/recent';
import { clearRecentAssets } from '@/lib/library/libraryDb';

type SetState = (partial: Partial<RecentFilesSliceState>) => void;

export interface RecentFilesSliceState {
  recentFiles: RecentFileEntry[];
}

export interface RecentFilesSlice {
  recentFiles: RecentFileEntry[];
  rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  clearRecentFiles: () => void;
}

export interface RecentFilesSlicePorts {
  set: SetState;
}

export function createRecentFilesSlice(ports: RecentFilesSlicePorts): RecentFilesSlice {
  const { set } = ports;

  return {
    recentFiles: loadRecentFiles(),
    rememberRecentFile: (name, kind) => set({ recentFiles: rememberRecentFile({ name, kind }) }),
    clearRecentFiles: () => {
      // The localStorage MRU and the `recentAssets` side table are two halves of
      // one list: clearing only the former leaves each entry's thumbnail and its
      // re-grantable FileSystemFileHandle behind, so "Clear Recent Files" would
      // silently keep a pointer to every file the user had opened. Fire and
      // forget — the side table is a cache keyed by MRU id, never the source of
      // truth, so the command stays synchronous.
      void clearRecentAssets();
      set({ recentFiles: clearStoredRecentFiles() });
    },
  };
}
