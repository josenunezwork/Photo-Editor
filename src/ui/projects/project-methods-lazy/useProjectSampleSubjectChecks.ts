import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleOption } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';

interface CheckResults {
  readonly options: readonly ProjectSampleOption[];
  readonly anchorClipped: boolean;
  readonly markSet: BrandMarkSet | null;
  readonly results: ReadonlyMap<string, ProjectSampleSubject | null>;
}

interface Session {
  readonly options: readonly ProjectSampleOption[];
  readonly anchorClipped: boolean;
  readonly markSet: BrandMarkSet | null;
  readonly results: Map<string, ProjectSampleSubject | null>;
  pending: string[];
  running: string | undefined;
  worker: Worker | null;
  stop: () => void;
  pump: () => void;
}

export function useProjectSampleSubjectChecks(
  active: boolean,
  options: readonly ProjectSampleOption[] | null,
  selectedSamples: readonly string[] | null,
  suggest: (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => readonly string[],
  documents: LibraryProject['documents'],
  anchorClipped: boolean,
  markSet: BrandMarkSet | null = null,
  chooseSubstitute?: (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => string | undefined,
): {
  readonly exactSubjects: ReadonlyMap<string, ProjectSampleSubject | null> | null;
  readonly suggested: readonly string[];
  readonly substituteId: string | undefined;
} {
  const [completed, setCompleted] = useState<CheckResults | null>(null);
  const latestDocuments = useRef(documents);
  useEffect(() => { latestDocuments.current = documents; }, [documents]);

  const exactSubjects = completed?.options === options
    && completed.anchorClipped === anchorClipped
    && completed.markSet === markSet ? completed.results : null;
  const suggested = useMemo(() => suggest(exactSubjects), [suggest, exactSubjects]);
  const samples = selectedSamples ?? suggested;
  const substituteId = chooseSubstitute?.(exactSubjects);
  const sessionRef = useRef<Session | null>(null);

  useEffect(() => {
    if (!active || !options) {
      sessionRef.current?.stop();
      return;
    }
    let session = sessionRef.current;
    if (!session || session.options !== options || session.anchorClipped !== anchorClipped || session.markSet !== markSet) {
      session?.stop();
      const results = new Map<string, ProjectSampleSubject | null>();
      const nextSession: Session = {
        options,
        anchorClipped,
        markSet,
        results,
        pending: [],
        running: undefined,
        worker: null,
        stop() {
          nextSession.pending = [];
          nextSession.running = undefined;
          if (nextSession.worker) {
            const current = nextSession.worker;
            nextSession.worker = null;
            current.onmessage = null;
            current.onerror = null;
            current.onmessageerror = null;
            current.terminate();
          }
        },
        pump() {
          if (sessionRef.current !== nextSession || nextSession.running !== undefined) return;
          const id = nextSession.pending.shift();
          if (id === undefined) {
            nextSession.stop();
            return;
          }
          const publish = () => {
            if (sessionRef.current !== nextSession) return;
            setCompleted({ options, anchorClipped, markSet, results: new Map(results) });
          };
          const unavailable = () => {
            if (sessionRef.current !== nextSession) return;
            if (nextSession.running !== undefined) results.set(nextSession.running, null);
            for (const queued of nextSession.pending) results.set(queued, null);
            nextSession.stop();
            publish();
          };
          if (!nextSession.worker) {
            try {
              const worker = new Worker(new URL('./projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' });
              worker.onmessage = (event: MessageEvent<ProjectSampleSubject | null>) => {
                if (sessionRef.current !== nextSession || nextSession.running === undefined) return;
                results.set(nextSession.running, event.data);
                nextSession.running = undefined;
                publish();
                nextSession.pump();
              };
              worker.onerror = event => { event.preventDefault(); unavailable(); };
              worker.onmessageerror = unavailable;
              nextSession.worker = worker;
            } catch {
              results.set(id, null);
              unavailable();
              return;
            }
          }
          nextSession.running = id;
          const request: ProjectSampleSubjectRequest = {
            id,
            anchorClipped,
            documents: latestDocuments.current.filter(ref => ref.id === id),
            ...(markSet ? { markSet } : {}),
          };
          try {
            nextSession.worker.postMessage(request);
          } catch {
            results.set(id, null);
            nextSession.running = undefined;
            publish();
            nextSession.pump();
          }
        },
      };
      session = nextSession;
      sessionRef.current = session;
    }
    const known = new Set(options.map(option => option.sample.id));
    session.pending = samples.filter(id => known.has(id) && !session.results.has(id) && id !== session.running);
    if (substituteId && known.has(substituteId) && !session.results.has(substituteId) && substituteId !== session.running) {
      session.pending.push(substituteId);
    }
    session.pump();
  }, [active, options, anchorClipped, markSet, samples, substituteId]);

  useEffect(() => () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
  }, []);

  return { exactSubjects, suggested, substituteId };
}
