import { useEffect, useRef, useState } from 'react';
import { ProjectFromNewerVersionError } from '@/lib/library/libraryDb';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectChanges } from '@/state/projectUndoStack';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { documentFlag, documentRating } from './browserModel';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

interface Reservation { current: () => boolean; finish: () => void }
type Edit = { rating: number | null } | { flag: 'pick' | 'reject' | null };
const findPhoto = (projectId: string, id: string) =>
  useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(photo => photo.id === id);
/** Direct review keys share the selection work reservation without opening a bulk-results report. */
export function useProjectGridMetadata(projectId: string, reserve: () => Reservation | null) {
  const [status, setStatus] = useState<{ error: boolean; message: string; change?: ProjectChange | null } | null>(null);
  const changes = useProjectChanges(projectId);
  const [failed, setFailed] = useState<{ id: string; edit: Edit } | null>(null);
  useEffect(() => { setStatus(null); setFailed(null); }, [projectId]);
  // A failed write's alert clears once the photo reaches the attempted value another way (details-panel stars) or leaves the project.
  useEffect(() => {
    if (!failed) return;
    const { id, edit } = failed;
    let present = Boolean(findPhoto(projectId, id));
    return useLibraryStore.subscribe((state, prev) => {
      if (state.projects === prev.projects) return;
      const ref = findPhoto(projectId, id);
      const reached = ref && ('rating' in edit ? documentRating(ref) === edit.rating : documentFlag(ref) === edit.flag);
      if (reached || (present && !ref)) { setStatus(null); setFailed(null); }
      present = Boolean(ref);
    });
  }, [failed, projectId]);
  const shownProject = useRef<string | null>(null);
  const run = useRef<{ writes: number; failedId: string | null }>({ writes: 0, failedId: null });
  useEffect(() => {
    shownProject.current = projectId;
    run.current = { writes: 0, failedId: null };
    return () => { shownProject.current = null; };
  }, [projectId]);
  /** Each press is sent at once: the project's turns save them in order, so none waits for the page or is dropped. */
  const apply = async (id: string, edit: Edit) => {
    const request = reserve();
    const shown = () => request ? request.current() : shownProject.current === projectId;
    const presses = run.current;
    if (presses.writes === 0) presses.failedId = null;
    presses.writes += 1;
    const fail = (message: string = COPY.metadataFailed) => { presses.failedId = id; setStatus({ error: true, message }); setFailed({ id, edit }); };
    try {
      const store = useLibraryStore.getState();
      const result = await ('rating' in edit ? store.setDocumentRating(projectId, id, edit.rating) : store.setDocumentFlag(projectId, id, edit.flag));
      const ref = result.status === 'missing' ? undefined : result.project.documents.find(photo => photo.id === id);
      const confirmed = ref && ('rating' in edit ? documentRating(ref) === edit.rating : documentFlag(ref) === edit.flag);
      if (shown()) {
        if (!confirmed) fail();
        // The next photo in a fast run of presses must not cover the failure of this one.
        else if (presses.failedId === null || presses.failedId === id) {
          presses.failedId = null;
          setStatus({ error: false, message: COPY.metadataSaved, change: result.receipt });
          setFailed(null);
        }
      }
    } catch (error) { if (shown()) fail(error instanceof ProjectFromNewerVersionError ? error.message : refusedChangeWords(error, COPY.metadataFailed)); }
    finally { presses.writes -= 1; request?.finish(); }
  };
  // A saved note goes once its change is undone.
  return { status: status?.change && !changes.includes(status.change) ? null : status, rate: (id: string, rating: number | null) => void apply(id, { rating }),
    flag: (id: string, flag: 'pick' | 'reject' | null) => void apply(id, { flag }) };
}
