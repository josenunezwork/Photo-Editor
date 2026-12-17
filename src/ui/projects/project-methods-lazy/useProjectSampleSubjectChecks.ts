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

/** What one check produced: a value to store, or a failure that marks the rest unavailable once it is the running check. */
type CheckOutcome = { readonly value: ProjectSampleSubject | null } | 'unavailable';

interface PoolWorker {
  readonly worker: Worker;
  busy: boolean;
}

interface Session {
  readonly seed: readonly ProjectSampleOption[];
  readonly anchorClipped: boolean;
  readonly markSet: BrandMarkSet | null;
  readonly results: Map<string, ProjectSampleSubject | null>;
  pending: string[];
  running: string | undefined;
  /** Answers that arrived ahead of their turn. Only the running id is ever stored in `results`, in serial order. */
  readonly answered: Map<string, CheckOutcome>;
  readonly inFlight: Set<string>;
  workers: PoolWorker[];
  readingPrep: AbortController | null;
  /** A publish is waiting for its render, so the effect recomputes `pending` before the next answer is stored. */
  awaitingRender: boolean;
  stop: () => void;
  pump: () => void;
}

/** Photos checked at once. Each check may decode a photo of up to 64 MP in its own worker. */
export function sampleSubjectCheckConcurrency(hardwareConcurrency: number | undefined): number {
  return Math.min(3, Math.max(1, (hardwareConcurrency ?? 3) - 2));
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
      const concurrency = sampleSubjectCheckConcurrency(globalThis.navigator?.hardwareConcurrency);
      const nextSession: Session = {
        seed,
        anchorClipped,
        markSet,
        results,
        pending: [],
        running: undefined,
        answered: new Map(),
        inFlight: new Set(),
        workers: [],
        readingPrep: null,
        awaitingRender: false,
        stop() {
          nextSession.readingPrep?.abort();
          nextSession.readingPrep = null;
          nextSession.pending = [];
          nextSession.running = undefined;
          nextSession.inFlight.clear();
          const workers = nextSession.workers;
          nextSession.workers = [];
          for (const { worker } of workers) release(worker);
        },
        pump() {
          if (sessionRef.current !== nextSession) return;
          if (nextSession.running === undefined) {
            const id = nextSession.pending.shift();
            if (id === undefined) {
              nextSession.stop();
              return;
            }
            nextSession.running = id;
          }
          const running = nextSession.running;
          const outcome = nextSession.answered.get(running);
          if (outcome !== undefined && !nextSession.awaitingRender) {
            if (outcome === 'unavailable') {
              unavailable();
              return;
            }
            results.set(running, outcome.value);
            nextSession.running = undefined;
            publish();
            nextSession.pump();
            return;
          }
          // Check the running photo first, then the ones queued after it, so their answers are ready when their turn comes.
          for (const id of [running, ...nextSession.pending]) {
            if (nextSession.inFlight.size >= concurrency) break;
            if (!nextSession.answered.has(id) && !nextSession.inFlight.has(id) && !results.has(id)) start(id);
          }
        },
      };
      const release = (worker: Worker) => {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      };
      const publish = () => {
        if (sessionRef.current !== nextSession) return;
        nextSession.awaitingRender = true;
        setCompleted({ seed, anchorClipped, markSet, results: new Map(results) });
      };
      const unavailable = () => {
        if (sessionRef.current !== nextSession) return;
        if (nextSession.running !== undefined) results.set(nextSession.running, null);
        for (const queued of nextSession.pending) results.set(queued, null);
        nextSession.stop();
        publish();
      };
      const settle = (id: string, outcome: CheckOutcome) => {
        if (sessionRef.current !== nextSession || !nextSession.inFlight.delete(id)) return;
        nextSession.answered.set(id, outcome);
        nextSession.pump();
      };
      const start = (id: string) => {
        nextSession.inFlight.add(id);
        const currentProject = latestProject.current;
        const dispatch = () => {
          let slot = nextSession.workers.find(candidate => !candidate.busy);
          if (!slot) {
            try {
              const worker = new Worker(new URL('./projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' });
              const created: PoolWorker = { worker, busy: false };
              nextSession.workers.push(created);
              slot = created;
            } catch {
              settle(id, 'unavailable');
              return;
            }
          }
          const used = slot;
          // A failed worker answers its own photo as unavailable and leaves the pool; the rest keep checking.
          const fail = () => {
            nextSession.workers = nextSession.workers.filter(candidate => candidate !== used);
            release(used.worker);
            settle(id, 'unavailable');
          };
          used.worker.onmessage = (event: MessageEvent<ProjectSampleSubject | null>) => {
            used.busy = false;
            settle(id, { value: event.data });
          };
          used.worker.onerror = event => { event.preventDefault(); fail(); };
          used.worker.onmessageerror = fail;
          const request: ProjectSampleSubjectRequest = {
            id,
            anchorClipped,
            projectId: currentProject.id,
            projectCreatedAt: currentProject.createdAt,
            documents: currentProject.documents.filter(ref => ref.id === id),
            ...(markSet ? { markSet } : {}),
          };
          used.busy = true;
          try {
            used.worker.postMessage(request);
          } catch {
            used.busy = false;
            settle(id, { value: null });
          }
        };
        // Preserve the foreground reader in browsers where a prep cache cannot exist.
        if (!globalThis.indexedDB || markSet?.templates.length || markSet?.overlayTemplates?.length) {
          dispatch();
          return;
        }
        nextSession.readingPrep ??= new AbortController();
        const controller = nextSession.readingPrep;
        void readValidPhotoPrep(currentProject, id, { signal: controller.signal }).then(prep => {
          if (controller.signal.aborted || sessionRef.current !== nextSession) return;
          const prepared = prep?.sampleSubjects?.[anchorClipped ? 1 : 0];
          if (!prepared) { dispatch(); return; }
          settle(id, { value: prepared });
        }).catch(() => {
          if (!controller.signal.aborted) settle(id, 'unavailable');
        });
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

  // Store an answer that arrived early only after the last publish rendered, as the one-at-a-time checks did.
  useEffect(() => {
    const session = sessionRef.current;
    if (!session?.awaitingRender) return;
    session.awaitingRender = false;
    session.pump();
  }, [completed]);

  useEffect(() => () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
  }, []);

  return { exactSubjects, suggested, substituteId };
}
