import { useEffect, useState } from 'react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectChanges } from '@/state/projectChangeOrder';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

interface Reservation { current: () => boolean; finish: () => void }
type Edit = { rating: number } | { flag: 'pick' | 'reject' };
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
      const reached = ref && ('rating' in edit ? ref.rating === edit.rating : ref.flag === edit.flag);
      if (reached || (present && !ref)) { setStatus(null); setFailed(null); }
      present = Boolean(ref);
    });
  }, [failed, projectId]);
  const apply = async (id: string, edit: Edit) => {
    const request = reserve();
    if (!request) return;
    try {
      const store = useLibraryStore.getState();
      const result = await ('rating' in edit ? store.setDocumentRating(projectId, id, edit.rating) : store.setDocumentFlag(projectId, id, edit.flag));
      const ref = result.status === 'missing' ? undefined : result.project.documents.find(photo => photo.id === id);
      const confirmed = ref && ('rating' in edit ? ref.rating === edit.rating : ref.flag === edit.flag);
      if (request.current()) {
        setStatus(!confirmed ? { error: true, message: COPY.metadataFailed } : { error: false, message: COPY.metadataSaved, change: result.receipt });
        setFailed(confirmed ? null : { id, edit });
      }
    } catch { if (request.current()) { setStatus({ error: true, message: COPY.metadataFailed }); setFailed({ id, edit }); } }
    finally { request.finish(); }
  };
  // A saved note goes once its change is undone.
  return { status: status?.change && !changes.includes(status.change) ? null : status, rate: (id: string, rating: number) => void apply(id, { rating }),
    flag: (id: string, flag: 'pick' | 'reject') => void apply(id, { flag }) };
}
