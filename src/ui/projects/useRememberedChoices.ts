/**
 * The project page's remembered choices for the shown run (ADR 0304). Outside `remember/` on purpose:
 * the page imports this file statically, so it holds only React, the jobs store and types, and reaches the runtime
 * (and through it the record) with `import()`. A failure anywhere leaves the view as it was; the page never sees it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { subscribeChoices } from './choiceNews';
import type {
  AskAgainV1, RememberOfferV1, RememberedOverride, RememberedState, RememberedTouchV1,
} from '@/ui/projects/remember/rememberRuntime';

export interface RememberedChoicesView {
  readonly offers: readonly RememberOfferV1[];
  readonly askAgain: readonly AskAgainV1[];
  /** Active choices of the shown run's look, with how many results of the shown run carry each. */
  readonly active: readonly { readonly fixId: string; readonly reason: ContextHoldReason; readonly override: RememberedOverride; readonly usedOn: number }[];
  readonly touches: readonly RememberedTouchV1[];
  readonly touchedRefIds: ReadonlySet<string>;
  readonly applying: { readonly done: number; readonly total: number } | null;
  readonly secondThoughts: ReadonlyMap<string, number>;
  readonly turnOn: (offer: RememberOfferV1) => Promise<boolean>;
  /** Every result this choice still carries, across all runs of the look (Forget needs them all, not only the shown run's). */
  readonly touchesOfFix: (fixId: string) => Promise<readonly RememberedTouchV1[]>;
  readonly refresh: () => void;
}

/** Re-reads come at most this often, the gap `useProjectRecord` uses for its catch-up. */
export const REMEMBERED_MIN_GAP_MS = 1_500;

type RememberRuntime = typeof import('@/ui/projects/remember/rememberRuntime');

/** How the runtime is loaded. Tests replace `load` with made ports; the page never does. */
export const rememberRuntimeLoader: { load: () => Promise<Pick<RememberRuntime,
  'readRememberedState' | 'applyAfterRun' | 'turnOnOffer' | 'touchesOfFix' | 'bindRun'>> } = {
  load: () => import('@/ui/projects/remember/rememberRuntime'),
};
const loadRuntime = () => rememberRuntimeLoader.load();

const EMPTY: RememberedState = { offers: [], askAgain: [], active: [], touches: [], secondThoughts: new Map() };
const TERMINAL: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled']);

/**
 * Runs whose applier has started in this page session. An applier cut short (the page closed, the run changed) is
 * taken out again at once, so the next visit tries again; one that finished or failed stays, so nothing loops.
 */
const appliedThisSession = new Set<string>();

interface Reader { request(): void; stop(): void }

/** One run's reads. Requests during a read are joined into one more read, no sooner than the gap after the last. */
function startReader(read: () => Promise<RememberedState>, onState: (state: RememberedState) => void, now: () => number = Date.now): Reader {
  let stopped = false;
  let working = false;
  let wanted = false;
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  async function run(): Promise<void> {
    if (working || stopped || !wanted) return;
    const wait = last + REMEMBERED_MIN_GAP_MS - now();
    if (wait > 0) {
      timer ??= setTimeout(() => { timer = null; void run(); }, wait);
      return;
    }
    working = true;
    wanted = false;
    try {
      const state = await read();
      if (!stopped) onState(state);
    } catch {
      // The view stays as it was.
    } finally {
      last = now();
      working = false;
      void run();
    }
  }
  return {
    request() { wanted = true; void run(); },
    stop() { stopped = true; if (timer) clearTimeout(timer); },
  };
}

export function useRememberedChoices(project: LibraryProject, job: AutomationJobRecord | null): RememberedChoicesView {
  const [state, setState] = useState<RememberedState>(EMPTY);
  const [applying, setApplying] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const jobRef = useRef(job);
  jobRef.current = job;
  // The runtime checks the run belongs to this project; this only spares a load for a run that is not a look run.
  const jobId = job?.plan.projectMethod ? job.id : null;
  const status = jobId ? job!.status : null;
  const reader = useRef<Reader | null>(null);

  useEffect(() => {
    setState(EMPTY);
    if (!jobId) return undefined;
    const started = startReader(async () => (await loadRuntime()).readRememberedState({
      project: projectRef.current, job: jobRef.current?.id === jobId ? jobRef.current : null, jobs: useAutomationJobsStore.getState().jobs,
    }), setState);
    reader.current = started;
    started.request();
    return () => { started.stop(); if (reader.current === started) reader.current = null; };
  }, [jobId, project.id, project.createdAt]);

  // So does every choice the person makes or takes back, wherever they do it.
  useEffect(() => subscribeChoices({ id: project.id, createdAt: project.createdAt }, () => reader.current?.request()), [project.id, project.createdAt]);

  // A run ending changes what the record says about it.
  useEffect(() => { if (status && TERMINAL.has(status)) reader.current?.request(); }, [status]);

  useEffect(() => {
    if (!jobId || status !== 'succeeded' || appliedThisSession.has(jobId)) return undefined;
    appliedThisSession.add(jobId);
    const controller = new AbortController();
    let finished = false;
    let changed = false;
    setApplying({ done: 0, total: 0 });
    void (async () => {
      try {
        const runtime = await loadRuntime();
        controller.signal.throwIfAborted();
        const outcome = await runtime.applyAfterRun(projectRef.current, jobId, {
          signal: controller.signal,
          onProgress: (done, total) => { if (!controller.signal.aborted) setApplying({ done, total }); },
        });
        changed = outcome.applied.length > 0;
      } catch {
        // A stopped or failed applier leaves the photos needing the person; nothing is tried again here.
      } finally {
        finished = true;
        if (!controller.signal.aborted) {
          // Only a pass that made drafts changed the run; an empty one leaves the jobs the page already holds.
          if (changed) await useAutomationJobsStore.getState().refresh().catch(() => undefined);
          setApplying(null);
          reader.current?.request();
        }
      }
    })();
    return () => {
      controller.abort();
      if (!finished) appliedThisSession.delete(jobId);
      setApplying(null);
    };
  }, [jobId, status, project.id, project.createdAt]);

  const turnOn = useCallback(async (offer: RememberOfferV1) => {
    try {
      return await (await loadRuntime()).turnOnOffer(projectRef.current, offer);
    } catch {
      return false;
    } finally {
      reader.current?.request();
    }
  }, []);

  const touchesOfFix = useCallback(async (fixId: string): Promise<readonly RememberedTouchV1[]> => {
    try {
      return await (await loadRuntime()).touchesOfFix(projectRef.current, useAutomationJobsStore.getState().jobs, fixId);
    } catch {
      return [];
    }
  }, []);

  const refresh = useCallback(() => { reader.current?.request(); }, []);
  const touchedRefIds = useMemo(() => new Set(state.touches.map(touch => touch.refId)), [state.touches]);

  return useMemo(() => ({ ...state, touchedRefIds, applying, turnOn, touchesOfFix, refresh }),
    [state, touchedRefIds, applying, turnOn, touchesOfFix, refresh]);
}

/**
 * Called where a person starts a look run. Writes the run's binding only for a run that stays on this device; any
 * other run gets none and so uses no remembered choice. Never throws.
 */
export async function bindPersonStartedRun(project: LibraryProject, jobId: string, deviceOnly: boolean): Promise<void> {
  if (!deviceOnly) return;
  try {
    await (await loadRuntime()).bindRun(project, jobId);
  } catch {
    // Not bound: the run then uses no remembered choice.
  }
}
