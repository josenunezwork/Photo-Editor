import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { JobHistoryReview } from '@/ui/automation/jobs/job-history-lazy/JobHistoryReview';

export interface AutomationJobHistoryOwner {
  readonly key: number;
  readonly jobId: string;
  readonly isCurrent: () => boolean;
  readonly read: <T>(operation: () => Promise<T>) => Promise<T | undefined>;
  readonly mayFocus: () => boolean;
  readonly bindContent: (element: HTMLDivElement | null) => void;
  readonly close: () => void;
  readonly restoreFocus: (fallback: () => void) => void;
}

interface HistoryRequest {
  readonly jobId: string;
  readonly session: object;
  readonly visit: object;
  readonly trigger: WeakRef<HTMLElement>;
  content: WeakRef<HTMLDivElement> | null;
  retired: boolean;
  returnClaim: boolean;
}

/** First-use review ownership; the shared read slot survives retirement until the native read settles. */
export function useAutomationJobHistoryReview(open: boolean, getVisit: () => object | null) {
  const lifetimeRef = useRef<{ session: object | null; pending: Promise<void> | null; sequence: number }>({ session: null, pending: null, sequence: 0 });
  const requestRef = useRef<HistoryRequest | null>(null);
  const [Workspace, setWorkspace] = useState<typeof JobHistoryReview | null>(null);
  const [review, setReview] = useState<{ owner: AutomationJobHistoryOwner; loading: boolean; failed: boolean } | null>(null);

  const retire = useCallback(() => {
    if (requestRef.current) requestRef.current.retired = true;
    requestRef.current = null;
    setReview(null);
  }, []);

  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    const session = open ? {} : null;
    lifetime.session = session;
    retire();
    return () => {
      if (lifetime.session === session) lifetime.session = null;
      if (requestRef.current) requestRef.current.retired = true;
      requestRef.current = null;
    };
  }, [open, retire]);

  const openReview = useCallback((jobId: string, trigger: HTMLElement) => {
    const session = lifetimeRef.current.session;
    const visit = getVisit();
    if (!session || !visit) return;
    retire();
    const request: HistoryRequest = { jobId, session, visit, trigger: new WeakRef(trigger),
      content: null, retired: false, returnClaim: false };
    requestRef.current = request;
    const ownsVisit = () => requestRef.current === request && lifetimeRef.current.session === session
      && getVisit() === visit;
    const isCurrent = () => ownsVisit() && !request.retired;
    const owner: AutomationJobHistoryOwner = {
      key: ++lifetimeRef.current.sequence, jobId, isCurrent,
      read: async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
        // Retired reads cannot be aborted. Replacement waits for their settlement before admitting its own read.
        while (lifetimeRef.current.pending) {
          await lifetimeRef.current.pending;
          if (!isCurrent()) return undefined;
        }
        if (!isCurrent()) return undefined;
        let release: () => void = () => undefined;
        const pending = new Promise<void>((resolve) => { release = resolve; });
        lifetimeRef.current.pending = pending;
        try { return await operation(); }
        finally {
          if (lifetimeRef.current.pending === pending) lifetimeRef.current.pending = null;
          release();
        }
      },
      mayFocus: () => {
        const opener = request.trigger.deref();
        return isCurrent() && Boolean(opener?.isConnected && opener.ownerDocument.activeElement === opener);
      },
      bindContent: (element) => {
        if (element && isCurrent()) request.content = new WeakRef(element);
      },
      close: () => {
        if (!isCurrent()) return;
        const content = request.content?.deref();
        request.returnClaim = Boolean(content?.contains(content.ownerDocument.activeElement));
        request.retired = true;
        setReview(null);
      },
      restoreFocus: (fallback) => {
        if (!ownsVisit()) return;
        const content = request.content?.deref();
        const opener = request.trigger.deref();
        const document = content?.ownerDocument ?? opener?.ownerDocument;
        const active = document?.activeElement;
        const mayReturn = Boolean(request.returnClaim && document
          && document.visibilityState === 'visible' && document.hasFocus()
          && (active === document.body || (active && content?.contains(active))));
        requestRef.current = null;
        if (!mayReturn) return;
        if (opener?.isConnected) opener.focus({ preventScroll: true });
        else fallback();
      },
    };
    setReview({ owner, loading: !Workspace, failed: false });
    if (Workspace) return;
    void import('@/ui/automation/jobs/job-history-lazy/JobHistoryReview').then((module) => {
      if (!isCurrent()) return;
      setWorkspace(() => module.JobHistoryReview);
      // Loaded code grants no modal presentation after another control claims focus; a fresh gesture reuses it.
      if (!owner.mayFocus()) {
        retire();
        return;
      }
      setReview({ owner, loading: false, failed: false });
    }, () => {
      if (isCurrent()) setReview({ owner, loading: false, failed: true });
    });
  }, [Workspace, getVisit, retire]);

  return { Workspace, review, openReview, retire };
}
