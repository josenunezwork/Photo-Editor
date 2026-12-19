import { useCallback, useEffect, useState } from 'react';
import { readProjectLookLabels, type ProjectLookLabel } from '@/lib/library/libraryDb';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';

/** Picks the first non-stale saved look in the same name order the Looks dialog uses. */
export function primarySavedProjectLook(labels: readonly ProjectLookLabel[] | undefined): ProjectLookLabel | null {
  if (!labels?.length) return null;
  const available = labels.filter(label => !label.stale);
  if (!available.length) return null;
  available.sort((a, b) => a.name.localeCompare(b.name));
  return available[0] ?? null;
}

/**
 * Reads a project's primary non-stale saved look label on demand without loading the Looks dialog,
 * opening photos, downloading models, or starting an engine. Refreshes when `looks-changed` arrives.
 */
export function useProjectSavedLookLabel(projectId: string | null | undefined): ProjectLookLabel | null {
  const [state, setState] = useState<{ readonly projectId: string; readonly look: ProjectLookLabel } | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    const apply = (look: ProjectLookLabel | null) => {
      if (!current) return;
      setState(previous => {
        const prior = previous?.projectId === projectId ? previous.look : null;
        if (prior === null && look === null) return previous;
        if (prior && look
          && prior.methodId === look.methodId
          && prior.name === look.name
          && prior.contentDigest === look.contentDigest) return previous;
        return look ? { projectId, look } : null;
      });
    };
    void readProjectLookLabels([projectId])
      .then(labels => apply(primarySavedProjectLook(labels.get(projectId))))
      .catch(() => apply(null));
    return () => { current = false; };
  }, [projectId, revision]);

  useEffect(() => {
    if (!projectId) return;
    return subscribeLibraryChanges(change => {
      if (!change || (change.kind === 'looks-changed' && change.projectId === projectId)) refresh();
    });
  }, [projectId, refresh]);

  return projectId && state?.projectId === projectId ? state.look : null;
}
