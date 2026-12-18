/**
 * The spot-check counts for one look run, read from the project record. Loads the record with `import()` so it stays
 * out of the first paint, reads once per `version` (not per render), and never shows a count from a partial read.
 */
import { useEffect, useRef, useState } from 'react';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import type { LibraryProject } from '@/lib/library/types';
import type { SpotCheckView } from './spotCheckTally';

export interface SpotCheckCountsState {
  readonly view: SpotCheckView | null;
  readonly unreadable: boolean;
}

const WAITING: SpotCheckCountsState = { view: null, unreadable: false };
const UNREADABLE: SpotCheckCountsState = { view: null, unreadable: true };

export function useSpotCheckCounts(input: {
  readonly project: Pick<LibraryProject, 'id' | 'createdAt'>;
  readonly jobId: string | null;
  readonly evidence: readonly ResultEvidenceV1[];
  /** Bumped by the page after the walk writes a look. */
  readonly version: number;
}): SpotCheckCountsState {
  const { project, jobId, evidence, version } = input;
  const [state, setState] = useState<SpotCheckCountsState>(WAITING);
  const evidenceRef = useRef(evidence);
  evidenceRef.current = evidence;
  const basised = evidence.find(row => row.basis !== null) ?? null;
  // The counter is what the read depends on, so rows arriving during a run do not re-read the record.
  const hasEvidence = evidence.length > 0;
  const counterKey = basised?.basis ? `${basised.basis.parts.look.lookContentDigest}|${basised.basis.parts.code.implementationDigest}` : '';

  useEffect(() => {
    if (jobId === null || !hasEvidence) { setState(WAITING); return undefined; }
    let cancelled = false;
    void (async () => {
      try {
        const [handle, counterOf, counts] = await Promise.all([
          import('@/lib/automation/project/record/projectRecordHandle'),
          import('@/lib/automation/project/record/lookCounter'),
          import('./spotCheckTally'),
        ]);
        const db = handle.projectRecord();
        const key = { projectId: project.id, projectCreatedAt: project.createdAt };
        const [looked, later, binding] = await Promise.all([
          db.readEventsOfType(key, 'result-looked'), db.readEventsOfType(key, 'found-later'), db.readRunBinding(jobId),
        ]);
        if (cancelled) return;
        if (looked.unreadable > 0 || looked.truncated || later.unreadable > 0 || later.truncated || binding.unreadable) { setState(UNREADABLE); return; }
        const first = evidenceRef.current.find(row => row.basis !== null);
        const counter = first ? await counterOf.lookCounterOf(first, binding.row) : null;
        if (cancelled) return;
        if (!counter) { setState(UNREADABLE); return; }
        setState({ view: counts.spotCheckView([...looked.rows, ...later.rows], counter, jobId), unreadable: false });
      } catch {
        if (!cancelled) setState(UNREADABLE);
      }
    })();
    return () => { cancelled = true; };
  }, [project.id, project.createdAt, jobId, hasEvidence, counterKey, version]);

  return state;
}
