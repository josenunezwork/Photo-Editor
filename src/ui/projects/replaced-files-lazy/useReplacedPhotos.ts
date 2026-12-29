import { useEffect, useMemo, useState } from 'react';

import type { LibraryDocumentRef } from '@/lib/library/types';

import { findReplacedPhotos, type ReplacedPhotosLook } from './replacedFiles';

/** Looks again when the person comes back to the window, since files are replaced outside it, and when `after` changes. */
export function useReplacedPhotos(documents: readonly LibraryDocumentRef[], after = '', { answered, onFirstLook }: ReplacedPhotosLook = {}): readonly LibraryDocumentRef[] {
  const [replaced, setReplaced] = useState<readonly LibraryDocumentRef[]>([]);
  const [visits, setVisits] = useState(0);
  useEffect(() => {
    const look = () => setVisits((count) => count + 1);
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);
  const linked = useMemo(() => documents.map((ref) => `${ref.id}:${ref.linkedFile?.hash ?? ref.sourceByteHash ?? ''}:${ref.linkedFile?.another?.modified ?? ''}`).join('\n'), [documents]);
  useEffect(() => {
    const controller = new AbortController();
    void findReplacedPhotos(documents, controller.signal, { answered, onFirstLook }).then((found) => {
      if (!controller.signal.aborted) setReplaced((before) => (before.length === 0 && found.length === 0 ? before : found));
    });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `linked` stands for the photos' files; a flag or a rating must not open them again.
  }, [linked, after, answered, onFirstLook, visits]);
  return replaced;
}
