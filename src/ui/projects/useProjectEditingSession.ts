import { useEffect } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';

export function useProjectEditingSession(project: LibraryProject, sessions: ReadonlyMap<string, readonly ProjectOpenSessionTarget[]>) {
  const targets = [...sessions.values()].flat().sort((a, b) => a.position - b.position);
  const ids = [...new Set(targets.map(target => target.refId))];
  const active = targets.find(target => target.current)?.refId ?? project.editingSession?.activeDocumentId ?? ids[0];
  const signature = JSON.stringify([ids, active]);
  const saved = JSON.stringify([project.editingSession?.documentIds, project.editingSession?.activeDocumentId]);
  useEffect(() => {
    if (ids.length === 0 || signature === saved) return;
    void useLibraryStore.getState().setProjectEditingSession(project.id, { documentIds: ids, activeDocumentId: active }).catch(() => {});
    // Only the serializable session identity can require another write.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ids and active are encoded in signature
  }, [project.id, signature, saved]);
}
