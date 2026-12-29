import {
  documentSaveStatusText,
  type DocumentStatusMeta,
  DOWNLOAD_REQUESTED,
  type ProjectCollectionSaveStatus,
} from '@/lib/document/documentStats';
import type { DocumentSaveDestination } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';

function projectCollectionSaveDetail(projectCollection: ProjectCollectionSaveStatus): string {
  const collectionName = `“${projectCollection.projectName}”`;
  switch (projectCollection.state) {
    case 'saved': return `Saved to this photo in ${collectionName} on this device`;
    case 'unsaved': return `Save to ${collectionName} with this button or the Save shortcut`;
    case 'saving': return `Saving to ${collectionName}`;
    case 'failed':
    case 'detached': return projectCollection.reason;
  }
}

export function documentSaveStatusMeta(
  document: Document | null,
  dirty: boolean,
  savedProjectName: string | null,
  savedProjectDestination: DocumentSaveDestination | null = null,
  projectCollection: ProjectCollectionSaveStatus | null = null,
  /** True in the desktop app, which writes to Downloads itself: no browser was asked for anything. */
  savesStraightToDownloads = false
): DocumentStatusMeta {
  const text = documentSaveStatusText(document, dirty, savedProjectName, savedProjectDestination, projectCollection);
  const label = savesStraightToDownloads && text === DOWNLOAD_REQUESTED ? 'Saved to Downloads' : text;

  if (!document) {
    return {
      ariaLabel: 'Document save state: No document',
      label,
      tooltip: 'No document open · create or open a document before saving',
    };
  }

  const projectDetail = projectCollection
    ? projectCollectionSaveDetail(projectCollection)
    : savedProjectName
      ? savedProjectDestination === 'on-disk'
        ? 'Saved to ' + savedProjectName + ' on disk'
        : savedProjectDestination === 'downloaded'
          ? savesStraightToDownloads
            ? 'Saved ' + savedProjectName + ' to Downloads'
            : 'Asked the browser to download ' + savedProjectName + '; check that it arrived'
          : 'Project file ' + savedProjectName
      : 'No project file yet';

  return {
    ariaLabel: 'Document save state: ' + label + '. ' + projectDetail,
    label,
    tooltip: !projectCollection && !savedProjectName && !dirty ? projectDetail : label + ' · ' + projectDetail,
  };
}
