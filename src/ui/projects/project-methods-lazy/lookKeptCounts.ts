import type { LibraryDocumentRef } from '@/lib/library/types';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import { photoDecided, photoDecidedCounts } from '@/ui/projects/overview/photoDecided';
import type { ProofSheetDataset } from './projectMethodProofSheet';

type FlaggedPhoto = Pick<LibraryDocumentRef, 'id' | 'flag'>;

/**
 * One look's kept and left-out photos, by the rule the project page counts by. A photo the person finished or left
 * out themselves counts for a look only when that look was run on it.
 */
export function lookKeptCounts({ documents, keptPhotoIds, runPhotoIds, fixKinds }: {
  readonly documents: readonly FlaggedPhoto[];
  readonly keptPhotoIds: ReadonlySet<string>;
  readonly runPhotoIds: ReadonlySet<string>;
  readonly fixKinds: PhotoDecisions['fixKinds'];
}): { readonly kept: number; readonly leftOut: number } {
  return photoDecidedCounts(documents.filter(ref => keptPhotoIds.has(ref.id) || runPhotoIds.has(ref.id)),
    { lookStates: new Map([...keptPhotoIds].map(id => [id, 'kept'] as const)), fixKinds });
}

/** The proof sheet's results as decided now: one kept (or ready) and then rejected or left out is neither. */
export function proofSheetAsDecided(dataset: ProofSheetDataset, documents: readonly FlaggedPhoto[], fixKinds: PhotoDecisions['fixKinds']): ProofSheetDataset {
  const refs = new Map(documents.map(ref => [ref.id, ref]));
  let keptTotal = dataset.keptTotal, readyTotal = dataset.readyTotal, leftOutTotal = 0;
  const entries = dataset.entries.map(entry => {
    if (entry.bucket !== 'kept' && entry.bucket !== 'ready') return entry;
    const lookStates = new Map([[entry.documentRefId, entry.bucket] as const]);
    if (photoDecided(refs.get(entry.documentRefId) ?? { id: entry.documentRefId }, { lookStates, fixKinds }) !== 'left-out') return entry;
    if (entry.bucket === 'kept') keptTotal -= 1; else readyTotal -= 1;
    leftOutTotal += 1;
    return { ...entry, bucket: 'left-out' as const };
  });
  return leftOutTotal ? { ...dataset, entries, keptTotal, readyTotal, leftOutTotal } : dataset;
}
