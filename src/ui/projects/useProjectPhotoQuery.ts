import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { sortDocuments, type DocumentSortOrder } from './browserModel';
import {
  EMPTY_PROJECT_PHOTO_QUERY, PROJECT_PHOTO_TITLE_LIMIT, filterProjectPhotos,
  projectPhotoCameraOptions, projectPhotoDateError, projectPhotoQueryActive,
  type ProjectPhotoQuery,
} from './projectPhotoQueryModel';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { projectSourceInventory } from './projectSourceDiscoveryModel';

/** Criteria are local project view preferences and survive editor visits. */
export function useProjectPhotoQuery(projectId: string, documents: readonly LibraryDocumentRef[], sort: DocumentSortOrder,
  initialQuery?: ProjectPhotoQuery, lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>,
  /** Ids of the photos the person left out of the look; read only by the `left-alone` look filter. */
  leftAlone?: ReadonlySet<string>) {
  const initialScope = () => ({ projectId, ...readProjectGridView(projectId),
    ...(initialQuery ? { query: initialQuery, expanded: true } : {}), resetVersion: 0 });
  const [scope, setScope] = useState(initialScope);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  if (scope.projectId !== projectId) {
    setScope(initialScope());
  }
  useEffect(() => {
    if (scope.projectId === projectId) writeProjectGridView(projectId, { query: scope.query, expanded: scope.expanded });
  }, [projectId, scope]);
  const query = scope.projectId === projectId ? scope.query : EMPTY_PROJECT_PHOTO_QUERY;
  const expanded = scope.projectId === projectId && scope.expanded;
  const change = (patch: Partial<ProjectPhotoQuery>) => setScope(current => current.projectId !== projectId ? current : {
    ...current, query: { ...current.query, ...patch,
      ...(patch.title !== undefined ? { title: patch.title.slice(0, PROJECT_PHOTO_TITLE_LIMIT) } : {}) },
  });
  const clear = useCallback(() => setScope(current => current.projectId !== projectId ? current : {
    ...current, query: { ...EMPTY_PROJECT_PHOTO_QUERY }, resetVersion: current.resetVersion + 1,
  }), [projectId]);
  const setExpanded = (value: boolean) => setScope(current => current.projectId !== projectId ? current : { ...current, expanded: value });
  const visibleDocuments = useMemo(() => sortDocuments(filterProjectPhotos(documents, query, lookStates, leftAlone), sort), [documents, leftAlone, lookStates, query, sort]);
  const cameraOptions = useMemo(() => projectPhotoCameraOptions(documents, query.camera), [documents, query.camera]);
  const sourceInventory = useMemo(() => projectSourceInventory(documents), [documents]);
  return { query, expanded, change, clear, setExpanded, visibleDocuments, cameraOptions, sourceInventory, titleInputRef, resetVersion: scope.resetVersion,
    active: projectPhotoQueryActive(query), dateError: projectPhotoDateError(query) };
}
