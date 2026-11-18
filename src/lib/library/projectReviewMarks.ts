import type { LibraryDocumentRef, LibraryProject } from './types';

/** A star rating (or `null` to clear it) or a cull flag (or `null` to clear it), applied to many photos at once. */
export type ReviewMark =
  | { field: 'rating'; value: number | null }
  | { field: 'flag'; value: 'pick' | 'reject' | null };
type MarkValue = number | 'pick' | 'reject' | null;
export interface ReviewMarkChange { id: string; before: MarkValue; after: MarkValue }
/** What one batched mark changed, so Undo can put back each photo's own earlier value. */
export interface ReviewMarkReceipt {
  projectId: string;
  createdAt: number;
  field: ReviewMark['field'];
  changes: readonly ReviewMarkChange[];
}

function markOf(ref: LibraryDocumentRef, field: ReviewMark['field']): MarkValue {
  return (field === 'rating' ? ref.rating : ref.flag) ?? null;
}

function withMark(ref: LibraryDocumentRef, field: ReviewMark['field'], value: MarkValue): LibraryDocumentRef {
  const next: LibraryDocumentRef = { ...ref };
  if (value === null) delete next[field];
  else if (field === 'rating') next.rating = value as number;
  else next.flag = value as 'pick' | 'reject';
  return next;
}

/**
 * Applies one mark to every listed photo still in the project, reading each
 * photo's earlier value from the same preimage the write replaces, so a rating
 * that landed a moment earlier is what Undo restores. Returns `null` when no
 * photo would change.
 */
export function markedProject(project: LibraryProject, ids: readonly string[], mark: ReviewMark, now = Date.now()):
  { project: LibraryProject; receipt: ReviewMarkReceipt } | null {
  const wanted = new Set(ids);
  const changes: ReviewMarkChange[] = [];
  const documents = project.documents.map(ref => {
    if (!wanted.has(ref.id)) return ref;
    const before = markOf(ref, mark.field);
    if (before === mark.value) return ref;
    changes.push({ id: ref.id, before, after: mark.value });
    return withMark(ref, mark.field, mark.value);
  });
  if (changes.length === 0) return null;
  return {
    project: { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents },
    receipt: { projectId: project.id, createdAt: project.createdAt, field: mark.field, changes },
  };
}

/**
 * Restores the earlier values in one write. A photo whose mark changed again
 * since (a single rating key, Cull) keeps that newer value; `null` means
 * nothing is left to restore or the project was replaced.
 */
export function unmarkedProject(project: LibraryProject, receipt: ReviewMarkReceipt, now = Date.now()): LibraryProject | null {
  if (project.id !== receipt.projectId || project.createdAt !== receipt.createdAt) return null;
  const changes = new Map(receipt.changes.map(change => [change.id, change]));
  let restored = 0;
  const documents = project.documents.map(ref => {
    const change = changes.get(ref.id);
    if (!change || markOf(ref, receipt.field) !== change.after) return ref;
    restored += 1;
    return withMark(ref, receipt.field, change.before);
  });
  if (restored === 0) return null;
  return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents };
}
