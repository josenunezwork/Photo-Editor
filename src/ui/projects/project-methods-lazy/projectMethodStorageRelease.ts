// Review's Free… offer: measures what this project's stopped runs hold (a read-only dry run) and frees it only on
// a person's click. Freeing deletes stored prepared results, so it never runs on its own.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectMethodStoppedRunRelease } from '@/lib/automation/project/jobs/projectMethodStorage';
import type { ProjectMethodStorageReleaseOffer } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as COPY } from './projectMethodStorageFullCopy';

export interface ProjectMethodStorageReleasePort {
  releaseStoppedRunCandidates(projectId: string, options?: { readonly dryRun?: boolean }): Promise<ProjectMethodStoppedRunRelease>;
}

export interface ProjectMethodStorageRelease {
  /** Absent while nothing is measured or nothing can be freed. */
  readonly offer: ProjectMethodStorageReleaseOffer | undefined;
  /** What the last Free… did, for a status line. */
  readonly message: string | null;
}

/**
 * `wanted` is true while the screen shows a storage-full reason; `measureKey` re-measures when it changes (the
 * job's `updatedAt`, so a run stopping elsewhere updates the size).
 */
export function useProjectMethodStorageRelease(
  database: ProjectMethodStorageReleasePort,
  projectId: string,
  wanted: boolean,
  measureKey: unknown,
): ProjectMethodStorageRelease {
  const [measured, setMeasured] = useState<ProjectMethodStoppedRunRelease | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [freedCount, setFreedCount] = useState(0);
  const mounted = useRef(true);
  const pendingRef = useRef(false);
  const generationRef = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    generationRef.current += 1;
    pendingRef.current = false;
    setMeasured(null);
    setMessage(null);
    setPending(false);
  }, [projectId]);
  useEffect(() => {
    if (!wanted) { setMeasured(null); return; }
    let active = true;
    Promise.resolve().then(() => database.releaseStoppedRunCandidates(projectId, { dryRun: true }))
      .then(result => { if (active) setMeasured(result); }, () => { if (active) setMeasured(null); });
    return () => { active = false; };
  }, [database, projectId, wanted, measureKey, freedCount]);
  const onFree = useCallback(() => {
    if (pendingRef.current || pending) return;
    const generation = generationRef.current;
    pendingRef.current = true;
    setPending(true);
    setMessage(null);
    Promise.resolve().then(() => database.releaseStoppedRunCandidates(projectId)).then(
      result => {
        if (mounted.current && generationRef.current === generation) {
          setMessage(result.bytes > 0 ? COPY.freed(result.bytes) : null);
        }
      },
      () => {
        if (mounted.current && generationRef.current === generation) {
          setMessage(COPY.failed);
        }
      },
    ).finally(() => {
      if (generationRef.current !== generation) return;
      pendingRef.current = false;
      if (!mounted.current) return;
      setPending(false);
      setFreedCount(count => count + 1);
    });
  }, [database, pending, projectId]);
  const offer = wanted && measured && measured.bytes > 0 && measured.runs > 0
    ? { bytes: measured.bytes, runs: measured.runs, pending, onFree } : undefined;
  return { offer, message };
}
