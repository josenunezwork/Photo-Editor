import {
  projectMethodFixHead,
  type ProjectMethodFix,
  type ProjectMethodFixHead,
  type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { groupNeedCheckRows, type ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';

/**
 * Groups the run results a person resolved in Review (the Fix ledger, `src/ui/projects/projectMethodFixes.ts`) by the
 * check that sent them there, so `Teach the Look from These Fixes…` can open Teach a Step with those photos labelled
 * Hold. Only a photo whose current pixels are still the ones the run saw is used: `Use the Original` and `Leave It
 * Out` leave the photo as it was, while a hand or Ask fix gives it a new saved version, and Teach a Step reads the
 * current version — teaching from it would label the corrected photo and send the after-image, which the engine does
 * not accept as evidence yet. Those fixes are counted, not grouped. Pure; reads nothing and sends nothing.
 */

export const PROJECT_METHOD_FIX_GROUP_MINIMUM = 2;

/** A Need-a-check-shaped group built from fixes; Teach a Step receives it through the same `group` prop. */
export interface ProjectMethodFixGroup extends ProjectMethodNeedCheckGroup {
  readonly fromFixes: { readonly kinds: ReadonlyMap<string, ProjectMethodFixKind> };
}

export interface ProjectMethodFixGroups {
  readonly groups: readonly ProjectMethodFixGroup[];
  /** Valid hand or Ask fixes for this run, which are never preselected (their current version is the edit). */
  readonly editedCount: number;
  /** Every photo with a valid fix for this run, grouped or not; none of them is a passing example. */
  readonly fixedPhotoIds: ReadonlySet<string>;
}

export function isProjectMethodFixGroup(group: ProjectMethodNeedCheckGroup | undefined): group is ProjectMethodFixGroup {
  return Boolean(group && 'fromFixes' in group && (group as Partial<ProjectMethodFixGroup>).fromFixes?.kinds instanceof Map);
}

const sameHead = (a: ProjectMethodFixHead, b: ProjectMethodFixHead) =>
  a.tileDocumentId === b.tileDocumentId && a.revisionAtAdd === b.revisionAtAdd && a.versionCount === b.versionCount;

export function projectMethodFixGroups(input: {
  readonly jobId: string;
  readonly rows: readonly ProjectMethodResultRow[];
  readonly fixes: readonly ProjectMethodFix[];
  readonly documents: readonly LibraryDocumentRef[];
  readonly minimum?: number;
}): ProjectMethodFixGroups {
  const { jobId, rows, fixes, documents } = input;
  const minimum = Math.max(1, input.minimum ?? PROJECT_METHOD_FIX_GROUP_MINIMUM);
  const rowsByOrdinal = new Map(rows.map(row => [row.ordinal, row]));
  const refs = new Map<string, LibraryDocumentRef | null>();
  for (const ref of documents) refs.set(ref.id, refs.has(ref.id) ? null : ref);
  const kinds = new Map<string, ProjectMethodFixKind>();
  const checked: ProjectMethodResultRow[] = [];
  const ready: ProjectMethodResultRow[] = [];
  const fixedPhotoIds = new Set<string>();
  let editedCount = 0;
  for (const fix of fixes) {
    if (fix.jobId !== jobId) continue;
    const row = rowsByOrdinal.get(fix.ordinal);
    if (!row || row.documentRefId !== fix.documentRefId || row.missing || kinds.has(row.documentRefId)) continue;
    const ref = refs.get(fix.documentRefId);
    const head = ref ? projectMethodFixHead(ref) : undefined;
    // A later save, restore or replacement voids the fix, exactly as Review reads it.
    if (!head || !sameHead(head, fix.fixedHead)) continue;
    fixedPhotoIds.add(row.documentRefId);
    if (!sameHead(fix.fixedHead, fix.recordedHead)) {
      if (fix.kind === 'by-hand' || fix.kind === 'ask') editedCount += 1;
      continue;
    }
    kinds.set(row.documentRefId, fix.kind);
    // The check that sent the photo to Review names the group; a Ready photo the person set aside has none.
    if (row.failure && row.state !== 'changed' && row.state !== 'kept') checked.push({ ...row, state: 'needs-check' });
    else ready.push(row);
  }

  const groups: ProjectMethodFixGroup[] = [];
  const fromFixes = (members: readonly ProjectMethodResultRow[]) =>
    ({ kinds: new Map(members.map(row => [row.documentRefId, kinds.get(row.documentRefId)!])) });
  for (const group of groupNeedCheckRows(checked)) {
    if (group.rows.length < minimum) continue;
    groups.push({ ...group, groupKey: `fixes:${group.groupKey}`, fromFixes: fromFixes(group.rows) });
  }
  if (ready.length >= minimum) {
    const ordered = [...ready].sort((a, b) => a.ordinal - b.ordinal);
    groups.push({
      kind: 'other-check',
      groupKey: 'fixes:ready',
      title: TEACH_COPY.fixesReadyGroupTitle,
      fix: '',
      canRetryWithSettings: false,
      rows: ordered,
      fromFixes: fromFixes(ordered),
    });
  }
  return { groups, editedCount, fixedPhotoIds };
}
