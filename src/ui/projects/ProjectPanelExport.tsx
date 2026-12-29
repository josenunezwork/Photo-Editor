import { useEffect, useRef } from 'react';

import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { ConfirmedBatchExportReview } from './batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { projectUnsavedPhotoIds } from './projectEditorSession';
import { finishedPhotos, ownFixPhotoIds } from './projectExportPlan';
import { useProjectBatchExportReview } from './useProjectBatchExportReview';
import { useProjectPhotoLookSnapshot } from './useProjectPhotoLookStates';

/** The project page's Export Photos window, opened from the editor's Projects panel. Mount it to ask; it settles once. */
export function ProjectPanelExport({ project, onSettle }: Readonly<{
  project: LibraryProject;
  onSettle: (review: ConfirmedBatchExportReview | null) => void;
}>) {
  const { review, dialog } = useProjectBatchExportReview(project.id, project.name);
  const { states: lookStates, fixKinds, status } = useProjectPhotoLookSnapshot(project);
  const latest = useRef({ project, review, lookStates, fixKinds, onSettle });
  useEffect(() => { latest.current = { project, review, lookStates, fixKinds, onSettle }; });
  // Which photos count as finished comes from the look records, so the window opens once they are read.
  const ready = status !== 'loading';
  useEffect(() => {
    if (!ready) return;
    const now = latest.current;
    const documents = now.project.documents.filter(ref => ref.source.kind !== 'placeholder');
    const { tabs, activeTabId } = useDocumentTabsStore.getState();
    const { document, dirty } = useEditorStore.getState();
    const fixedPhotoIds = ownFixPhotoIds(now.fixKinds);
    let asking = true;
    void now.review({
      documents,
      namingUniverse: documents,
      elsewhere: now.project.documents.filter(ref => ref.source.kind === 'placeholder'),
      scope: PROJECT_BATCH_EXPORT_COPY.photoScopes.all,
      scopeOptions: [{ id: 'all', documents }, { id: 'edited-kept', documents: finishedPhotos(documents, now) }],
      lookStates: now.lookStates,
      fixKinds: now.fixKinds,
      unsavedPhotoIds: projectUnsavedPhotoIds(now.project, tabs, activeTabId, document, dirty),
      ...(fixedPhotoIds.size ? { fixedPhotoIds } : {}),
    }).then(answer => { if (asking) latest.current.onSettle(answer); });
    return () => { asking = false; };
  }, [ready]);
  return dialog;
}
