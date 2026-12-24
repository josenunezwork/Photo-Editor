import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { photoDecided } from '@/ui/projects/overview/photoDecided';
import type { ProjectMethodResultRow } from './projectMethodFlow';

const LOOK_STATE: Partial<Record<ProjectMethodResultRow['state'], 'kept' | 'ready' | 'needs-check'>> = {
  kept: 'kept', changed: 'ready', 'needs-check': 'needs-check', uncertain: 'needs-check',
};

export interface ReviewKeptCounts {
  /** The run's photos that are kept, and those left out, each as the project page counts them (`photoDecided`). */
  readonly kept: number;
  readonly leftOut: number;
  /** Photos with a result to keep, and any other the person has decided. */
  readonly total: number;
  /** The kept results, by ordinal, whose photo was rejected or left out since. */
  readonly keptThenLeftOut: ReadonlySet<number>;
}

export function reviewKeptCounts({ rows, prepared, documents, fixKinds }: {
  readonly rows: readonly ProjectMethodResultRow[];
  readonly prepared: (row: ProjectMethodResultRow) => boolean;
  readonly documents: readonly Pick<LibraryDocumentRef, 'id' | 'flag'>[];
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
}): ReviewKeptCounts {
  const refs = new Map(documents.map(ref => [ref.id, ref]));
  const lookStates = new Map(rows.map(row => [row.documentRefId, LOOK_STATE[row.state] ?? 'none'] as const));
  const counts = { kept: 0, leftOut: 0, total: 0 };
  const keptThenLeftOut = new Set<number>();
  for (const row of rows) {
    const decided = photoDecided(refs.get(row.documentRefId) ?? { id: row.documentRefId }, { lookStates, fixKinds });
    if (decided || prepared(row)) counts.total += 1;
    if (decided === 'kept') counts.kept += 1;
    if (decided === 'left-out') {
      counts.leftOut += 1;
      if (row.state === 'kept') keptThenLeftOut.add(row.ordinal);
    }
  }
  return { ...counts, keptThenLeftOut };
}
