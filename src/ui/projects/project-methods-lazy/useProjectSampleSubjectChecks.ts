import { useEffect, useRef, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleOption } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';

interface CheckResults {
  readonly options: readonly ProjectSampleOption[];
  readonly results: ReadonlyMap<string, ProjectSampleSubject | null>;
}

export function useProjectSampleSubjectChecks(active: boolean, options: readonly ProjectSampleOption[] | null,
  samples: readonly string[], documents: LibraryProject['documents']): ReadonlyMap<string, ProjectSampleSubject | null> | null {
  const [completed, setCompleted] = useState<CheckResults | null>(null);
  const completedNow = useRef(completed);
  const chosen = useRef(samples);
  useEffect(() => { chosen.current = samples; }, [samples]);

  useEffect(() => {
    if (!active || !options || typeof Worker !== 'function') return;
    const results = new Map(completedNow.current?.options === options ? completedNow.current.results : []);
    const pending = new Set(options.map(option => option.sample.id).filter(id => !results.has(id)));
    if (!pending.size) return;
    let worker: Worker;
    try { worker = new Worker(new URL('./projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' }); }
    catch { return; }
    let stopped = false;
    let running: string | undefined;
    let cancelIdle: (() => void) | undefined;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelIdle?.();
      worker.terminate();
    };
    const nextChosen = () => chosen.current.find(id => pending.has(id));
    const schedule = () => {
      if (!pending.size) { stop(); return; }
      const preferred = nextChosen();
      if (preferred !== undefined) { dispatch(preferred); return; }
      // Recheck the selection at dispatch so a newly chosen photo moves ahead of unstarted background work.
      const whenIdle = () => {
        cancelIdle = undefined;
        const id = nextChosen() ?? pending.values().next().value;
        if (id !== undefined) dispatch(id);
      };
      if (typeof requestIdleCallback === 'function') {
        const idle = requestIdleCallback(whenIdle, { timeout: 250 });
        cancelIdle = () => cancelIdleCallback(idle);
      } else {
        const idle = setTimeout(whenIdle, 0);
        cancelIdle = () => clearTimeout(idle);
      }
    };
    const finish = (result: ProjectSampleSubject | null) => {
      if (stopped || running === undefined) return;
      results.set(running, result);
      running = undefined;
      const next = { options, results: new Map(results) };
      completedNow.current = next;
      setCompleted(next);
      schedule();
    };
    const dispatch = (id: string) => {
      if (stopped) return;
      pending.delete(id);
      running = id;
      const request: ProjectSampleSubjectRequest = { id, documents: documents.filter(ref => ref.id === id) };
      try { worker.postMessage(request); } catch { finish(null); }
    };
    worker.onmessage = (event: MessageEvent<ProjectSampleSubject | null>) => finish(event.data);
    worker.onerror = event => { event.preventDefault(); stop(); };
    worker.onmessageerror = stop;
    schedule();
    // Terminating the worker also interrupts a synchronous matte check or snapshot decode.
    return stop;
  }, [active, options, documents]);

  return completed?.options === options ? completed.results : null;
}
