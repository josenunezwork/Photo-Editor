import type { ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { documentFlag, documentRating } from './browserModel';
import { filterProjectPhotos, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export type ProjectTileCullEdit =
  | { kind: 'rating'; value: number | null }
  | { kind: 'flag'; value: 'pick' | 'reject' | null };

export interface ProjectTileCullTarget {
  id: string;
  title: string;
  next: string | null;
  previous: string | null;
}

export interface ProjectTileCullOutcome {
  target: ProjectTileCullTarget;
  edit: ProjectTileCullEdit;
  status: 'pending' | 'changed' | 'no-op' | 'absent' | 'missing' | 'unconfirmed';
  excluded: boolean;
  returnedValue?: number | 'pick' | 'reject' | null;
}

export function captureProjectTileCullTarget(ref: LibraryDocumentRef, shown: readonly LibraryDocumentRef[]): ProjectTileCullTarget | null {
  const index = shown.findIndex(candidate => candidate.id === ref.id);
  if (index < 0 || shown.some((candidate, other) => other !== index && candidate.id === ref.id)) return null;
  return { id: ref.id, title: ref.title.slice(0, 512), next: shown[index + 1]?.id ?? null, previous: shown[index - 1]?.id ?? null };
}

/** Keep only transaction evidence; the durable project row is never retained by the presentation. */
export function classifyProjectTileCullResult(target: ProjectTileCullTarget, edit: ProjectTileCullEdit,
  result: ProjectMutationResult, query: ProjectPhotoQuery): ProjectTileCullOutcome {
  if (result.status === 'missing') return { target, edit, status: 'missing', excluded: false };
  const refs = result.project.documents.filter(ref => ref.id === target.id);
  if (refs.length === 0) return { target, edit, status: 'absent', excluded: false };
  if (refs.length !== 1) return { target, edit, status: 'unconfirmed', excluded: false };
  const ref = refs[0];
  const returnedValue = edit.kind === 'rating' ? documentRating(ref) : documentFlag(ref);
  const confirmed = result.status === 'changed' && returnedValue === edit.value;
  return { target, edit, returnedValue, status: result.status === 'changed' && !confirmed ? 'unconfirmed' : result.status,
    excluded: confirmed && filterProjectPhotos([ref], { ...query, lookState: 'any' }).length === 0 };
}

export function projectTileCullNeighbor(target: ProjectTileCullTarget, shown: readonly LibraryDocumentRef[]): string | null {
  for (const id of [target.next, target.previous]) {
    if (id !== null && shown.filter(ref => ref.id === id).length === 1) return id;
  }
  return null;
}

export function projectTileCullViewKey(query: ProjectPhotoQuery, sort: string, reset: number): string {
  return JSON.stringify([query.title, query.flag, query.rating, query.camera, query.capture,
    query.size, query.shape, query.lookState,
    query.from, query.to, query.fromInvalid, query.toInvalid, query.source, query.structure, query.versions, sort, reset]);
}
