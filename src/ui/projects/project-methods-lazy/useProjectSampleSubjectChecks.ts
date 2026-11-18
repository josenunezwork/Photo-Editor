import { useEffect, useRef, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleOption } from './projectMethodFlow';
import type { ProjectSampleSubject } from './projectMethodSampleSubject';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';

interface CheckResults {
  readonly options: readonly ProjectSampleOption[];
  readonly results: ReadonlyMap<string, ProjectSampleSubject | null>;
}

export function useProjectSampleSubjectChecks(mode: 'all' | 'chosen' | null, options: readonly ProjectSampleOption[] | null,
  samples: readonly string[], documents: LibraryProject['documents'], anchorClipped: boolean): ReadonlyMap<string, ProjectSampleSubject | null> | null {
  const [completed, setCompleted] = useState<CheckResults | null>(null);
  const completedNow = useRef(completed);
  const chosen = useRef(samples);
  const latestDocuments = useRef(documents);
  useEffect(() => { chosen.current = samples; }, [samples]);
  useEffect(() => { latestDocuments.current = documents; }, [documents]);

  useEffect(() => {
    if (!mode || !options) return;
    const results = new Map(completedNow.current?.options === options ? completedNow.current.results : []);
    const ids = mode === 'chosen' ? chosen.current : options.map(option => option.sample.id);
    const pending = new Set(ids.filter(id => !results.has(id)));
    if (!pending.size) return;
    let stopped = false;
    let running: string | undefined;
    let cancelIdle: (() => void) | undefined;
    let worker: Worker;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelIdle?.();
      worker?.terminate();
    };
    const publish = () => {
      const next = { options, results: new Map(results) };
      completedNow.current = next;
      setCompleted(next);
    };
    const unavailable = () => {
      if (stopped) return;
      if (running !== undefined) results.set(running, null);
      for (const id of pending) results.set(id, null);
      stop();
      publish();
    };
    try { worker = new Worker(new URL('./projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' }); }
    catch { unavailable(); return; }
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
      publish();
      schedule();
    };
    const dispatch = (id: string) => {
      if (stopped) return;
      pending.delete(id);
      running = id;
      const request: ProjectSampleSubjectRequest = { id, anchorClipped, documents: latestDocuments.current.filter(ref => ref.id === id) };
      try { worker.postMessage(request); } catch { finish(null); }
    };
    worker.onmessage = (event: MessageEvent<ProjectSampleSubject | null>) => finish(event.data);
    worker.onerror = event => { event.preventDefault(); unavailable(); };
    worker.onmessageerror = unavailable;
    schedule();
    // Terminating the worker also interrupts a synchronous matte check or snapshot decode.
    return stop;
  }, [mode, options, anchorClipped]);

  return completed?.options === options ? completed.results : null;
}
