import { useMemo } from 'react';

import { isLinkedFileTakenAsIs, isLinkedFileUnproven } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useReplacedPhotos } from '@/ui/projects/replaced-files-lazy/useReplacedPhotos';

const LOOK = { answered: true };

/** What an export makes of photos that lie on a replaced file. */
export interface ReplacedInExport {
  /** These do not go out. */
  readonly leftOut: readonly LibraryDocumentRef[];
  /** These go out as edited before their file was replaced. */
  readonly earlier: readonly LibraryDocumentRef[];
  /** These go out, though nobody can check their files. */
  readonly unproven: readonly LibraryDocumentRef[];
}

/** The person already said that the file of this photo is another photo; an edited one goes out as it should. */
export const isFileAnswered = ({ linkedFile }: LibraryDocumentRef): boolean => linkedFile?.another !== undefined;

export function useReplacedInExport(photos: readonly LibraryDocumentRef[], originals: boolean): ReplacedInExport {
  const replaced = useReplacedPhotos(photos, '', LOOK);
  return useMemo(() => {
    const inExport = replaced.filter((ref) => photos.some((photo) => photo.id === ref.id));
    const isRead = ({ source }: LibraryDocumentRef) => originals || source.kind !== 'snapshot';
    const leftOut = inExport.filter((ref) => isRead(ref) && !isLinkedFileTakenAsIs(ref));
    return {
      leftOut,
      earlier: inExport.filter((ref) => !isRead(ref) && !isFileAnswered(ref)),
      unproven: photos.filter((ref) => isRead(ref) && isLinkedFileUnproven(ref) && !leftOut.includes(ref)),
    };
  }, [originals, photos, replaced]);
}
