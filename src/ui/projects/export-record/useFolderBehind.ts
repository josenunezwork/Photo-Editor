import { useEffect, useState } from 'react';

import type { FolderBehind } from '@/lib/library/exportRecord/exportFolderStand';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

/**
 * A folder of this project that holds photos changed since it was written, though nothing changed since the last export.
 * `reading` turns the look on; `version` is anything that changes when the record was read again.
 */
export function useFolderBehind(
  project: Pick<LibraryProject, 'id' | 'createdAt'>, documents: readonly LibraryDocumentRef[], reading: boolean, version: unknown,
): FolderBehind | 'unknown' | null {
  const [behind, setBehind] = useState<FolderBehind | 'unknown' | null>(null);
  const { id, createdAt } = project;
  useEffect(() => {
    setBehind(null);
    if (!reading) return;
    const controller = new AbortController();
    void import('./exportFolderReading')
      .then(({ readFolderBehind }) => readFolderBehind({ id, createdAt }, documents, controller.signal))
      .catch(() => 'unknown' as const)
      .then(next => { if (!controller.signal.aborted) setBehind(next); });
    return () => controller.abort();
  }, [createdAt, documents, id, reading, version]);
  return behind;
}
