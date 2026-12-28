import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { canShowNeedCheckProduct } from './projectMethodNeedCheckModel';
import type { ShowProductDialogProps } from './ShowProductDialog';

const ShowProductDialog = lazy(() => import('./ShowProductDialog'));

/** Review's window for held photos: which photo it opens on, and the window itself while it is open. */
export function useShowProduct(jobId: string, project: LibraryProject, checks: readonly ProjectMethodResultRow[], refresh: () => void):
{ /** Opens on `row` and goes on through `among`, or through every held photo. */
  readonly open: (row: ProjectMethodResultRow, among?: readonly ProjectMethodResultRow[]) => void; readonly dialog: ReactNode } {
  const [shown, setShown] = useState<Pick<ShowProductDialogProps, 'first' | 'photos' | 'project'> | null>(null);
  return {
    // The held photos as they stand now, so the next one opens in the order the person sees.
    open: ({ ordinal }, among = checks) => setShown({ first: ordinal, project, photos: among.filter(canShowNeedCheckProduct)
      .map(row => ({ ordinal: row.ordinal, documentRefId: row.documentRefId, title: project.documents.find(({ id }) => id === row.documentRefId)?.title ?? row.documentRefId })) }),
    dialog: shown ? <Suspense fallback={null}>
      <ShowProductDialog {...shown} jobId={jobId} onClose={() => setShown(null)}
        onChanged={() => { refresh(); void useAutomationJobsStore.getState().refresh().catch(() => undefined); }} />
    </Suspense> : null,
  };
}
