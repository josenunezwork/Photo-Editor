import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectDocumentTarget } from '@/ui/projects/projectDocumentBatch';
import { PROJECT_DUPLICATE_COPY as COPY } from './projectDuplicateCopy';

function sameSource(a: LibraryDocumentRef['source'], b: LibraryDocumentRef['source']): boolean {
  if (a.kind === 'snapshot' && b.kind === 'snapshot') return a.tileDocumentId === b.tileDocumentId;
  if (a.kind === 'handle' && b.kind === 'handle') return a.handle.name === b.handle.name;
  if (a.kind === 'folder' && b.kind === 'folder') return a.grantId === b.grantId && a.path === b.path;
  return false;
}

function sameReviewedPhoto(current: LibraryDocumentRef, reviewed: LibraryDocumentRef): boolean {
  return current.addedAt === reviewed.addedAt && current.title === reviewed.title
    && current.width === reviewed.width && current.height === reviewed.height
    && current.layerCount === reviewed.layerCount && current.revisionAtAdd === reviewed.revisionAtAdd
    && current.rating === reviewed.rating && current.flag === reviewed.flag
    && sameSource(current.source, reviewed.source)
    && JSON.stringify(current.versions ?? []) === JSON.stringify(reviewed.versions ?? []);
}

export function duplicateRemovalTarget(createdAt: number, duplicate: LibraryDocumentRef, keeper: LibraryDocumentRef): ProjectDocumentTarget {
  return {
    id: duplicate.id,
    title: duplicate.title,
    sourceKind: duplicate.source.kind,
    // The comparison may sit open while another tab saves a photo. Check both
    // sides in the same transaction that would detach the extra.
    removalGuard: project => {
      const duplicates = project.documents.filter(ref => ref.id === duplicate.id);
      const keepers = project.documents.filter(ref => ref.id === keeper.id);
      if (project.createdAt !== createdAt || project.deletedAt !== undefined || duplicates.length !== 1 || keepers.length !== 1
        || !sameReviewedPhoto(duplicates[0], duplicate) || !sameReviewedPhoto(keepers[0], keeper)) throw new Error(COPY.changed);
    },
  };
}
