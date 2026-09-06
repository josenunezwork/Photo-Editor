import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { projectSeriesReviewExpectationV1 } from '@/lib/automation/agent/project/projectSeriesReview';

export type ProjectSeriesReviewCategoryV1 = 'not-fully-measured' | 'clipping' | 'findings' | 'no-findings';
const RANK: Readonly<Record<ProjectSeriesReviewCategoryV1, number>> = { 'not-fully-measured': 0, clipping: 1, findings: 2, 'no-findings': 3 };

export function projectSeriesReviewCategoryV1(item: AutomationJobItem): ProjectSeriesReviewCategoryV1 {
  if ((item.libraryReviewJournal && item.libraryReviewJournal.state !== 'settled') || item.status !== 'succeeded' || !item.criticReceipt || item.criticReceipt.notMeasured.length > 0) return 'not-fully-measured';
  if (item.criticReceipt.deltas.some((delta) => delta.criticId === 'highlight-clipping-introduced' || delta.criticId === 'shadow-clipping-introduced')) return 'clipping';
  return item.criticReceipt.deltas.length > 0 ? 'findings' : 'no-findings';
}

/** Projection only: never reorder the ledger or infer a Keep verdict from a critic. */
export function projectSeriesReviewRowsV1(items: readonly AutomationJobItem[], project: LibraryProject | null) {
  return items.map((item) => {
    const ref = project?.documents.find((candidate) => candidate.id === item.documentRefId);
    const receipt = item.libraryVersion;
    const incomplete = receipt?.state === 'committed' || receipt?.state === 'put-back' ? null
      : item.status === 'pending' ? 'pending' as const : item.status === 'skipped' ? 'skipped' as const : 'unconfirmed' as const;
    const afterTileId = receipt?.state === 'put-back'
      ? ref?.versions?.find((version) => version.id === receipt.alternateVersionId)?.tileDocumentId ?? null
      : receipt?.currentTileId ?? null;
    return {
      item,
      incomplete,
      title: ref?.title ?? null,
      category: projectSeriesReviewCategoryV1(item),
      beforeTileId: receipt?.priorTileId ?? null,
      afterTileId,
      expectation: item.libraryReviewJournal && item.libraryReviewJournal.state !== 'settled' ? null : projectSeriesReviewExpectationV1(item, project),
    };
  }).sort((left, right) => RANK[left.category] - RANK[right.category] || left.item.ordinal - right.item.ordinal);
}
