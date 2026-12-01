import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { readValidPhotoPrep } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleOption } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';

interface CheckResults {
  readonly seed: readonly ProjectSampleOption[];
  readonly anchorClipped: boolean;
  readonly markSet: BrandMarkSet | null;
  readonly results: ReadonlyMap<string, ProjectSampleSubject | null>;
}

interface Session {
  readonly seed: readonly ProjectSampleOption[];
  readonly anchorClipped: boolean;
  readonly markSet: BrandMarkSet | null;
  readonly results: Map<string, ProjectSampleSubject | null>;
  pending: string[];
  running: string | undefined;
  worker: Worker | null;
  readingPrep: AbortController | null;
  stop: () => void;
  pump: () => void;
}

export function useProjectSampleSubjectChecks(
  active: boolean,
  options: readonly ProjectSampleOption[] | null,
  seed: readonly ProjectSampleOption[] | null,
  selectedSamples: readonly string[] | null,
  suggest: (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => readonly string[],
  project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>,
  anchorClipped: boolean,
  markSet: BrandMarkSet | null = null,
  chooseSubstitute?: (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => string | undefined,
): {
  readonly exactSubjects: ReadonlyMap<string, ProjectSampleSubject | null> | null;
  readonly suggested: readonly string[];
  readonly substituteId: string | undefined;
} {
  const [completed, setCompleted] = useState<CheckResults | null>(null);
  const latestProject = useRef(project);
  useEffect(() => { latestProject.current = project; }, [project]);

  const exactSubjects = completed?.seed === seed
    && completed.anchorClipped === anchorClipped
    && completed.markSet === markSet ? completed.results : null;
  const suggested = useMemo(() => suggest(exactSubjects), [suggest, exactSubjects]);
  const samples = selectedSamples ?? suggested;
  const substituteId = chooseSubstitute?.(exactSubjects);
  const sessionRef = useRef<Session | null>(null);

  useEffect(() => {
    if (!active || !options || !seed) {
      sessionRef.current?.stop();
      return;
    }
    let session = sessionRef.current;
    // Appending options can add checks to this session without invalidating work on the first batch.
    if (!session || session.seed !== seed || session.anchorClipped !== anchorClipped || session.markSet !== markSet) {
      session?.stop();
      const results = new Map<string, ProjectSampleSubject | null>();
      const nextSession: Session = {
        seed,
        anchorClipped,
        markSet,
        results,
        pending: [],
        running: undefined,
        worker: null,
        readingPrep: null,
        stop() {
          nextSession.readingPrep?.abort();
          nextSession.readingPrep = null;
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
            setCompleted({ seed, anchorClipped, markSet, results: new Map(results) });
          };
          const unavailable = () => {
            if (sessionRef.current !== nextSession) return;
            if (nextSession.running !== undefined) results.set(nextSession.running, null);
            for (const queued of nextSession.pending) results.set(queued, null);
            nextSession.stop();
            publish();
          };
          const currentProject = latestProject.current;
          nextSession.running = id;
          const dispatch = () => {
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
                unavailable();
                return;
              }
            }
            const request: ProjectSampleSubjectRequest = {
              id,
              anchorClipped,
              projectId: currentProject.id,
              projectCreatedAt: currentProject.createdAt,
              documents: currentProject.documents.filter(ref => ref.id === id),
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
          };
          // Preserve the foreground reader in browsers where a prep cache cannot exist.
          if (!globalThis.indexedDB || markSet?.templates.length || markSet?.overlayTemplates?.length) {
            dispatch();
            return;
          }
          const controller = new AbortController();
          nextSession.readingPrep = controller;
          void readValidPhotoPrep(currentProject, id, { signal: controller.signal }).then(prep => {
            if (controller.signal.aborted || sessionRef.current !== nextSession) return;
            nextSession.readingPrep = null;
            const prepared = prep?.sampleSubjects?.[anchorClipped ? 1 : 0];
            if (!prepared) { dispatch(); return; }
            results.set(id, prepared);
            nextSession.running = undefined;
            publish();
            nextSession.pump();
          }).catch(unavailable);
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
  }, [active, options, seed, anchorClipped, markSet, samples, substituteId]);

  useEffect(() => () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
  }, []);

  return { exactSubjects, suggested, substituteId };
}
