import type { ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryProject } from '@/lib/library/types';
import { updateFixes } from '@/ui/projects/projectMethodFixRecords';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import type { GroupDecisionStore } from './projectMethodGroupDecisions';

type Undone = Parameters<GroupDecisionStore['undo']>[0];

/**
 * Review's Undo of Use the Original or Leave Out, for every photo of one decision: they need the person again. The
 * page's buttons and the one-photo menu save the same answer in the Fix ledger too, so it goes from there first; left
 * behind, it would still settle the photo. All or nothing: when the decision itself cannot be undone, the ledger is put
 * back as it was, unless something else has been written to it since.
 */
export function undoReviewDecisions(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  store: Pick<GroupDecisionStore, 'undo'>,
  undone: Undone,
): ReturnType<GroupDecisionStore['undo']> {
  const key = ({ ordinal, documentRefId }: Pick<ProjectMethodFix, 'ordinal' | 'documentRefId'>) => JSON.stringify([ordinal, documentRefId]);
  const rows = new Set(undone.entries.map(key));
  let before: ProjectMethodFix[] | null = null;
  // An unreadable ledger settles no photo, so there is nothing in it to take back.
  const cleared = loadFixes(project).ok ? updateFixes(project, undefined, fixes => {
    const left = fixes.filter(fix => !((fix.kind === 'original' || fix.kind === 'left-out') && fix.jobId === undone.jobId && rows.has(key(fix))));
    if (left.length === fixes.length) return null;
    before = [...fixes];
    return left;
  }) : { saved: null };
  if (!cleared) return { ok: false, reason: 'storage' };
  const result = store.undo(undone);
  if (!result.ok && before) updateFixes(project, undefined, (_fixes, saved) => saved === cleared.saved ? before : null);
  return result;
}
