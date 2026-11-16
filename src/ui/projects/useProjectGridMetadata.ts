import { useEffect, useState } from 'react';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

interface Reservation { current: () => boolean; finish: () => void }
/** Direct review keys share the selection work reservation without opening a bulk-results report. */
export function useProjectGridMetadata(projectId: string, reserve: () => Reservation | null) {
  const [status, setStatus] = useState<{ error: boolean; message: string } | null>(null);
  useEffect(() => setStatus(null), [projectId]);
  const apply = async (id: string, edit: { rating: number } | { flag: 'pick' | 'reject' }) => {
    const request = reserve();
    if (!request) return;
    try {
      const store = useLibraryStore.getState();
      const result = await ('rating' in edit ? store.setDocumentRating(projectId, id, edit.rating) : store.setDocumentFlag(projectId, id, edit.flag));
      const ref = result.status === 'missing' ? undefined : result.project.documents.find(photo => photo.id === id);
      const confirmed = ref && ('rating' in edit ? ref.rating === edit.rating : ref.flag === edit.flag);
      if (request.current()) setStatus(!confirmed
        ? { error: true, message: COPY.metadataFailed }
        : { error: false, message: COPY.metadataSaved });
    } catch { if (request.current()) setStatus({ error: true, message: COPY.metadataFailed }); }
    finally { request.finish(); }
  };
  return { status, rate: (id: string, rating: number) => void apply(id, { rating }),
    flag: (id: string, flag: 'pick' | 'reject') => void apply(id, { flag }) };
}
