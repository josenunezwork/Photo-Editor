import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectStageIds } from './overview/projectOverview';
import { sortDocuments, type DocumentSortOrder } from './browserModel';
import {
  EMPTY_PROJECT_PHOTO_QUERY, PROJECT_PHOTO_TITLE_LIMIT, searchProjectPhotos,
  projectPhotoCameraOptions, projectPhotoDateError, projectStageOfFilter, projectPhotoQueryActive,
  type ProjectPhotoQuery,
} from './projectPhotoQueryModel';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { projectSourceInventory } from './projectSourceDiscoveryModel';

const QUERY_PERSIST_DEBOUNCE_MS = 150;

function sameDocuments(a: readonly LibraryDocumentRef[], b: readonly LibraryDocumentRef[]): boolean {
  return a === b || (a.length === b.length && a.every((ref, index) => ref === b[index]));
}

/** Criteria are local project view preferences and survive editor visits. */
export function useProjectPhotoQuery(projectId: string, documents: readonly LibraryDocumentRef[], sort: DocumentSortOrder,
  initialQuery?: ProjectPhotoQuery, lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>,
  /** Ids of the photos the person left out of the look; read only by the `left-alone` look filter. */
  leftAlone?: ReadonlySet<string>,
  /** Ids of the photos changed or added since the last export; read only by `changed-since-export`. */
  changedIds?: ReadonlySet<string>,
  /** The overview's photos per stage; read only by the `stage-` look filters. */
  stageIds?: ProjectStageIds) {
  const initialScope = () => ({ projectId, ...readProjectGridView(projectId),
    ...(initialQuery ? { query: initialQuery, expanded: true } : {}), resetVersion: 0 });
  const [scope, setScope] = useState(initialScope);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const pendingWrite = useRef<{ projectId: string; query: ProjectPhotoQuery; expanded: boolean } | null>(null);
  const flushWrite = useCallback(() => {
    const pending = pendingWrite.current;
    if (!pending) return;
    pendingWrite.current = null;
    writeProjectGridView(pending.projectId, { query: pending.query, expanded: pending.expanded });
  }, []);
  if (scope.projectId !== projectId) {
    flushWrite();
    setScope(initialScope());
  }
  useEffect(() => {
    if (scope.projectId !== projectId) return;
    pendingWrite.current = { projectId, query: scope.query, expanded: scope.expanded };
    const timer = window.setTimeout(flushWrite, QUERY_PERSIST_DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); };
  }, [flushWrite, projectId, scope]);
  useEffect(() => () => { flushWrite(); }, [flushWrite]);
  const query = scope.projectId === projectId ? scope.query : EMPTY_PROJECT_PHOTO_QUERY;
  const expanded = scope.projectId === projectId && scope.expanded;
  const change = (patch: Partial<ProjectPhotoQuery>) => setScope(current => current.projectId !== projectId ? current : {
    ...current, query: { ...current.query, ...patch,
      ...(patch.title !== undefined ? { title: patch.title.slice(0, PROJECT_PHOTO_TITLE_LIMIT) } : {}) },
    // Typing patches one date; only a clear empties both, and it must also drop a half-typed native date (see the bar's key).
    ...(patch.from === '' && patch.to === '' ? { resetVersion: current.resetVersion + 1 } : {}),
  });
  const clear = useCallback(() => setScope(current => current.projectId !== projectId ? current : {
    ...current, query: { ...EMPTY_PROJECT_PHOTO_QUERY }, resetVersion: current.resetVersion + 1,
  }), [projectId]);
  /** Clears every filter but the name search. */
  const keepOnlyTitle = () => setScope(current => current.projectId !== projectId ? current : {
    ...current, query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: current.query.title }, resetVersion: current.resetVersion + 1,
  });
  const setExpanded = (value: boolean) => setScope(current => current.projectId !== projectId ? current : { ...current, expanded: value });
  /** The photos any query would show, unsorted: what the chips' counts and the empty message count. */
  const matching = useCallback((other: ProjectPhotoQuery) => searchProjectPhotos(documents, other, lookStates, leftAlone, changedIds, stageIds),
    [changedIds, documents, leftAlone, lookStates, stageIds]);
  // Only the set the chosen look filter reads: a run changes the others about once a second, and with no such filter on
  // that would filter and sort every photo again to the same list. `matchesPhoto` is what decides which filter reads which.
  const changedRead = query.lookState === 'changed-since-export' ? changedIds : undefined;
  const leftAloneRead = query.lookState === 'left-alone' || query.lookState === 'usual-choice' || query.lookState === 'destination' ? leftAlone : undefined;
  const stageRead = projectStageOfFilter(query.lookState) ? stageIds : undefined;
  const statesRead = query.lookState === 'any' || stageRead || changedRead || leftAloneRead ? undefined : lookStates;
  // Sorted once, then narrowed: filtering keeps the order, so a keystroke never sorts the project again.
  const sortedDocuments = useMemo(() => sortDocuments(documents, sort), [documents, sort]);
  const matches = useMemo(
    () => searchProjectPhotos(sortedDocuments, query, statesRead, leftAloneRead, changedRead, stageRead),
    [changedRead, stageRead, sortedDocuments, leftAloneRead, statesRead, query],
  );
  // A letter that changes nothing keeps the earlier list, so the grid does not order and lay out the same photos again.
  const shownRef = useRef(matches);
  if (!sameDocuments(shownRef.current, matches)) shownRef.current = matches;
  const visibleDocuments = shownRef.current;
  const cameraOptions = useMemo(() => projectPhotoCameraOptions(documents, query.camera), [documents, query.camera]);
  const sourceInventory = useMemo(() => projectSourceInventory(documents), [documents]);
  return { query, expanded, change, clear, keepOnlyTitle, setExpanded, matching, visibleDocuments, cameraOptions, sourceInventory, titleInputRef, resetVersion: scope.resetVersion,
    active: projectPhotoQueryActive(query), dateError: projectPhotoDateError(query) };
}
