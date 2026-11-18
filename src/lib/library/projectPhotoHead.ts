import type { LibraryDocumentRef } from './types';

export interface ProjectPhotoHead {
  readonly tileDocumentId: string | null;
  readonly revisionAtAdd: number | null;
}

export type ProjectPhotoConflictOrigin = 'local' | 'peer';

export function projectPhotoHead(ref: LibraryDocumentRef): ProjectPhotoHead | undefined {
  if (ref.source.kind === 'placeholder') return undefined;
  return { tileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    revisionAtAdd: ref.revisionAtAdd ?? null };
}

export function matchesProjectPhotoHead(ref: LibraryDocumentRef | undefined, expected: Partial<ProjectPhotoHead>): boolean {
  const head = ref && projectPhotoHead(ref);
  return !!head && (expected.tileDocumentId === undefined || head.tileDocumentId === expected.tileDocumentId)
    && (expected.revisionAtAdd === undefined || head.revisionAtAdd === expected.revisionAtAdd);
}
