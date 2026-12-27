import { useCallback, useEffect, useState } from 'react';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openFilmWindow } from '@/ui/layout/menuBar/filmWindows';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';

import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import type { ProjectOptionsAction } from './ProjectOptionsMenu';

/** Tracks a project's saved film and builds its menu action + selection launcher without adding lines to ProjectDetail. */
export function useProjectFilmEntry(
  project: Pick<LibraryProject, 'id' | 'createdAt' | 'name' | 'documents'>,
  captureSelected: () => readonly LibraryDocumentRef[],
  openerEl: () => HTMLElement | null,
  busy: boolean,
): { readonly menuAction: ProjectOptionsAction; readonly openForPhotos: (photos: readonly LibraryDocumentRef[]) => void } {
  const [hasFilm, setHasFilm] = useState(false);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    setHasFilm(false);
    void import('@/lib/library/projectFilmDatabase').then(async ({ hasProjectFilm, subscribeProjectFilmSaved }) => {
      if (!active) return;
      unsubscribe = subscribeProjectFilmSaved((saved) => {
        if (saved.id === project.id && saved.createdAt === project.createdAt) setHasFilm(true);
      });
      if (await hasProjectFilm({ id: project.id, createdAt: project.createdAt }) && active) setHasFilm(true);
    }).catch(() => undefined);
    return () => { active = false; unsubscribe?.(); };
  }, [project.createdAt, project.id]);

  const openForPhotos = useCallback((photos: readonly LibraryDocumentRef[]) => {
    openFilmWindow({
      project: { id: project.id, createdAt: project.createdAt, name: project.name, allPhotos: project.documents },
      chosen: photos,
    });
  }, [project.createdAt, project.documents, project.id, project.name]);

  const menuAction: ProjectOptionsAction = {
    key: 'make-film',
    label: hasFilm ? COPY.openFilm : COPY.makeFilm,
    dataAttribute: 'data-project-make-film',
    detail: !hasFilm && project.documents.length < 5 ? COPY.makeFilmRange : undefined,
    refused: busy || (!hasFilm && project.documents.length < 5),
    onSelect: () => {
      rememberDialogOpener(openerEl());
      const selected = captureSelected();
      const chosen = !hasFilm
        ? (selected.length >= 5 && selected.length <= 60 ? selected : project.documents.slice(0, 60))
        : undefined;
      openFilmWindow({
        project: { id: project.id, createdAt: project.createdAt, name: project.name, allPhotos: project.documents },
        ...(chosen ? { chosen } : { reopenSaved: true }),
      });
    },
  };

  return { menuAction, openForPhotos };
}
