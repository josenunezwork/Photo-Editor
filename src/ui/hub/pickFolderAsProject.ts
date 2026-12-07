import { pickDirectory, PROJECT_DIRECTORY_SCAN_MAX_DEPTH, scanOpenableFilesInDirectory } from '@/lib/platform/fsAccess';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanDepthNotice, folderScanLimitNotice, folderScanWasTruncated } from '@/ui/projects/folderScanCopy';
import { projectImportFeedback } from '@/ui/projects/projectImportResultModel';
import { requestDropProject } from './hubDropProject';
import { HUB_FOLDER_MATCH_COPY } from './hubFolderMatchCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

type FolderProjectPickerDeps = Pick<CanvasActions, 'showToast' | 'openFileList'> & {
  beforeRequest?: () => void;
};

let pickingFolder = false;

export async function pickFolderAsProject(deps: FolderProjectPickerDeps): Promise<'requested' | 'cancelled' | 'empty' | 'failed' | 'busy'> {
  if (pickingFolder) return 'busy';
  pickingFolder = true;
  try {
    // The native picker needs the click's user activation before loading the classifier.
    const directory = await pickDirectory();
    if (!directory) return 'cancelled';

    const { isIngestableFileName } = await import('@/lib/library/bulkIngest');
    const { entries, skippedDirectoriesAtMaxDepth } = await scanOpenableFilesInDirectory(directory, isIngestableFileName, {
      maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
      maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES,
    });
    if (skippedDirectoriesAtMaxDepth > 0) {
      projectImportFeedback(() => deps.showToast(folderScanDepthNotice(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH), 'info'));
    }
    if (entries.length === 0) {
      projectImportFeedback(() => deps.showToast(PROJECTS_SECTION_COPY.importFolderEmpty, 'info'));
      return 'empty';
    }

    const files = entries.map(entry => entry.file);
    const handles = entries.map(entry => entry.handle);
    const limitReached = folderScanWasTruncated(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES);
    if (limitReached) {
      projectImportFeedback(() => deps.showToast(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES), 'info'));
    }
    deps.beforeRequest?.();
    requestDropProject({
      files,
      handles,
      folderName: directory.name,
      folderScan: { limitReached },
      openInTabs: () => { void deps.openFileList(files, {}, handles); },
      onAlreadyInProject: (match) => {
        const open = () => useLibraryStore.getState().selectHubProject(match.projectId);
        projectImportFeedback(() => deps.showToast(HUB_FOLDER_MATCH_COPY.alreadyInProject(match.name), 'info', { label: HUB_FOLDER_MATCH_COPY.open, run: open }));
      },
    });
    return 'requested';
  } catch {
    projectImportFeedback(() => deps.showToast(PROJECTS_SECTION_COPY.importFolderFailed, 'error'));
    return 'failed';
  } finally {
    pickingFolder = false;
  }
}
