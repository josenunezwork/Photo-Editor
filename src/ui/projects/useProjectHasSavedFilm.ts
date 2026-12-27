import { useCallback, useEffect, useState } from 'react';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openPhotoFilm, PROJECT_FILM_SAVED_EVENT } from '@/ui/layout/menuBar/photoFilmEvent';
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
    setHasFilm(false);
    void import('@/lib/library/projectFilmDatabase')
      .then(({ hasProjectFilm }) => hasProjectFilm({ id: project.id, createdAt: project.createdAt }))
      .then((found) => { if (active) setHasFilm(found); })
      .catch(() => undefined);

    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ readonly projectId: string; readonly projectCreatedAt: number }>).detail;
      if (detail?.projectId === project.id && detail.projectCreatedAt === project.createdAt) {
        setHasFilm(true);
      }
    };
    window.addEventListener(PROJECT_FILM_SAVED_EVENT, onSaved);
    return () => {
      active = false;
      window.removeEventListener(PROJECT_FILM_SAVED_EVENT, onSaved);
    };
  }, [project.createdAt, project.id]);

  const openForPhotos = useCallback((photos: readonly LibraryDocumentRef[]) => {
    openPhotoFilm({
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
      openPhotoFilm({
        project: { id: project.id, createdAt: project.createdAt, name: project.name, allPhotos: project.documents },
        ...(chosen ? { chosen } : { reopenSaved: true }),
      });
    },
  };

  return { menuAction, openForPhotos };
}
