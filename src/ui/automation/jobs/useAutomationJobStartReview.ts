import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { AGENT_SHIFT_NOT_BEFORE_HORIZON_MS } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { shortenName } from '@/lib/shell/copyFormat';
import type { JobStartReview } from '@/ui/automation/jobs/start-review/JobStartReview';

import type { AutomationJobControlCommand } from './automationJobControlOutcomes';
import { JOB_START_REVIEW_COPY } from './jobStartReviewCopy';
import { automationJobDisplayName } from './automationJobsViewModel';

type RunControl = (jobId: string, jobName: string, command: AutomationJobControlCommand) => Promise<void>;

export interface AutomationJobStartReviewOwner {
  readonly key: number;
  readonly jobId: string;
  readonly jobName: string;
  readonly jobNameShortened: boolean;
  readonly originalFloor: number | null;
  readonly openedAt: number;
  readonly mayFocus: () => boolean;
  readonly bindContent: (element: HTMLDivElement | null) => void;
  readonly close: () => void;
  readonly save: (notBeforeAt: number, dispatch: RunControl) => boolean;
}

interface StartRequest {
  readonly key: number;
  readonly jobId: string;
  readonly jobName: string;
  readonly originalFloor: number | null;
  readonly updatedAt: number;
  readonly visit: object;
  readonly session: object;
  readonly trigger: WeakRef<HTMLElement>;
  readonly root: WeakRef<HTMLDivElement> | null;
  content: WeakRef<HTMLDivElement> | null;
  owner: AutomationJobStartReviewOwner | null;
  focusTransfer: boolean;
}

interface StartPresentation {
  readonly Editor: typeof JobStartReview | null;
  readonly review: { readonly owner: AutomationJobStartReviewOwner; readonly failed: boolean } | null;
  readonly notice: string | null;
}

function matchesStartRequest(request: StartRequest, job: AutomationJobRecord | undefined): boolean {
  return job?.status === 'queued' && job.plan.kind === 'project-batch-v1'
    && job.updatedAt === request.updatedAt && (job.notBeforeAt ?? null) === request.originalFloor;
}

/** Scalar visit ownership uses the Jobs observation; native saves outlive the consumed review. */
export function useAutomationJobStartReview(
  open: boolean,
  jobs: readonly AutomationJobRecord[],
  getVisit: () => object | null,
  exactTargetToken: string | null,
) {
  const lifetimeRef = useRef<{ session: object | null; sequence: number; loading: boolean }>({ session: null, sequence: 0, loading: false });
  const requestRef = useRef<StartRequest | null>(null);
  const [presentation, setPresentation] = useState<StartPresentation>({ Editor: null, review: null, notice: null });

  const retire = useCallback(() => {
    requestRef.current = null;
    setPresentation((current) => ({ ...current, review: null, notice: null }));
  }, []);

  const ownsVisit = useCallback((request: StartRequest) => requestRef.current === request
    && lifetimeRef.current.session === request.session && getVisit() === request.visit, [getVisit]);

  const isCurrent = useCallback((request: StartRequest) => ownsVisit(request)
    && matchesStartRequest(request, useAutomationJobsStore.getState().jobs.find((job) => job.id === request.jobId)), [ownsVisit]);

  const closeRequest = useCallback((request: StartRequest, notice: string | null = null, returnToRoot = false) => {
    if (!ownsVisit(request)) return;
    const content = request.content?.deref();
    const document = content?.ownerDocument;
    const mayReturn = Boolean(content && document?.visibilityState === 'visible' && document.hasFocus()
      && content.contains(document.activeElement));
    requestRef.current = null;
    setPresentation((current) => ({ ...current, review: null, notice }));
    if (!mayReturn) return;
    const trigger = request.trigger.deref();
    if (!returnToRoot && trigger?.isConnected && !(trigger instanceof HTMLButtonElement && trigger.disabled)) {
      trigger.focus({ preventScroll: true });
    } else {
      const root = request.root?.deref();
      if (root?.isConnected) root.focus({ preventScroll: true });
    }
  }, [ownsVisit]);

  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    const session = open ? {} : null;
    lifetime.session = session;
    retire();
    return () => {
      if (lifetime.session === session) lifetime.session = null;
      requestRef.current = null;
    };
  }, [open, exactTargetToken, retire]);

  useLayoutEffect(() => {
    const request = requestRef.current;
    if (request && !matchesStartRequest(request, jobs.find((job) => job.id === request.jobId))) {
      closeRequest(request, JOB_START_REVIEW_COPY.changed);
    }
  }, [jobs, closeRequest]);

  const loadEditor = useCallback(() => {
    if (lifetimeRef.current.loading) return;
    lifetimeRef.current.loading = true;
    void import('@/ui/automation/jobs/start-review/JobStartReview').then((module) => {
      lifetimeRef.current.loading = false;
      const request = requestRef.current;
      const owner = request?.owner;
      if (!request || !owner || !isCurrent(request)) return;
      if (!owner.mayFocus()) { retire(); return; }
      const content = request.content?.deref();
      request.focusTransfer = Boolean(content?.contains(content.ownerDocument.activeElement));
      setPresentation({ Editor: module.JobStartReview, review: { owner, failed: false }, notice: null });
    }, () => {
      lifetimeRef.current.loading = false;
      const request = requestRef.current;
      const owner = request?.owner;
      if (request && owner && isCurrent(request)) {
        setPresentation((current) => ({ ...current, review: { owner, failed: true } }));
      }
    });
  }, [isCurrent, retire]);

  const openReview = useCallback((jobId: string, trigger: HTMLElement, root: HTMLDivElement | null) => {
    const session = lifetimeRef.current.session;
    const visit = getVisit();
    const job = useAutomationJobsStore.getState().jobs.find((candidate) => candidate.id === jobId);
    if (!session || !visit || job?.status !== 'queued' || job.plan.kind !== 'project-batch-v1') return;
    const request: StartRequest = {
      key: ++lifetimeRef.current.sequence, jobId, jobName: shortenName(automationJobDisplayName(job), 256),
      originalFloor: job.notBeforeAt ?? null, updatedAt: job.updatedAt, session, visit,
      trigger: new WeakRef(trigger), root: root ? new WeakRef(root) : null, content: null, owner: null, focusTransfer: false,
    };
    requestRef.current = request;
    const owner: AutomationJobStartReviewOwner = {
      key: request.key, jobId, jobName: request.jobName, originalFloor: request.originalFloor, openedAt: Date.now(),
      jobNameShortened: automationJobDisplayName(job).length > 256,
      mayFocus: () => {
        const opener = request.trigger.deref();
        const content = request.content?.deref();
        const document = opener?.ownerDocument;
        const mayTransfer = request.focusTransfer;
        request.focusTransfer = false;
        return isCurrent(request) && Boolean(document?.visibilityState === 'visible' && document.hasFocus()
          && (document.activeElement === opener || content?.contains(document.activeElement)
            || (mayTransfer && document.activeElement === document.body)));
      },
      bindContent: (element) => { if (element && ownsVisit(request)) request.content = new WeakRef(element); },
      close: () => closeRequest(request),
      save: (notBeforeAt, dispatch) => {
        const now = Date.now();
        if (!isCurrent(request) || !Number.isSafeInteger(notBeforeAt) || notBeforeAt <= now
          || notBeforeAt > now + AGENT_SHIFT_NOT_BEFORE_HORIZON_MS) return false;
        // Consume before dispatch; neither a rerender nor another press can repeat this save.
        closeRequest(request, null, true);
        void dispatch(jobId, request.jobName, { kind: 'earliest-start', requested: notBeforeAt });
        return true;
      },
    };
    request.owner = owner;
    setPresentation((current) => ({ ...current, review: { owner, failed: false }, notice: null }));
    if (!presentation.Editor) loadEditor();
  }, [closeRequest, getVisit, isCurrent, loadEditor, ownsVisit, presentation.Editor]);

  const closeOnEscape = useCallback((event: KeyboardEvent) => {
    const request = requestRef.current;
    const content = request?.content?.deref();
    if (request && content?.contains(content.ownerDocument.activeElement)) {
      event.preventDefault();
      if (!event.isComposing && event.keyCode !== 229) closeRequest(request);
    }
  }, [closeRequest]);

  return { ...presentation, openReview, retire, closeOnEscape };
}
