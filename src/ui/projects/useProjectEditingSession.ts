import { useEffect } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';

export function useProjectEditingSession(project: LibraryProject, sessions: ReadonlyMap<string, readonly ProjectOpenSessionTarget[]>) {
  const targets = [...sessions.values()].flat().sort((a, b) => a.position - b.position);
  const ids = [...new Set(targets.map(target => target.refId))];
  const active = targets.find(target => target.current)?.refId ?? ids[0];
  const signature = JSON.stringify([ids, active]);
  useEffect(() => {
    const session = useLibraryStore.getState().projects.find(candidate => candidate.id === project.id)?.editingSession;
    const saved = JSON.stringify([session?.documentIds, session?.activeDocumentId]);
    if (ids.length === 0 || signature === saved) return;
    void useLibraryStore.getState().setProjectEditingSession(project.id, { documentIds: ids, activeDocumentId: active }).catch(() => {});
    // A peer's Continue shortcut cannot drive writes from this tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ids and active are encoded in the local signature
  }, [project.id, signature]);
}
