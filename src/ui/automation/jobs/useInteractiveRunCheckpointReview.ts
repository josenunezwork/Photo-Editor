import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import {
  beginInteractiveAgentRunRecoveryRequest,
  isInteractiveAgentRunRecoveryRequestCurrent,
  type InteractiveAgentRunRecoveryLocator,
  type InteractiveAgentRunRecoveryRequestToken,
} from '@/automationRuntime/interactiveAgentRunRecoveryBridge';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

import {
  interactiveRunCheckpointCanOpenRecovery,
  projectInteractiveRunCheckpointReview,
  type InteractiveRunCheckpointReviewSnapshot,
} from './interactiveRunCheckpointReview';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from './interactiveRunCheckpointReviewCopy';

export interface InteractiveRunCheckpointReviewState {
  readonly captureOwner: object;
  readonly jobId: string;
  readonly snapshot: InteractiveRunCheckpointReviewSnapshot | null;
  readonly loading: boolean;
  readonly handoffPending: boolean;
  readonly unavailable: boolean;
  readonly requiresRefresh: boolean;
  readonly feedback: string | null;
  readonly deletion: Readonly<{
    status: 'confirm' | 'pending' | 'deleted' | 'missing' | 'conflict' | 'corrupt' | 'unconfirmed';
    checkpointDigest: string;
    updatedAt: number;
    checked: 'loaded' | 'missing' | 'corrupt' | 'failed' | null;
  }> | null;
}

interface ReviewRequest {
  readonly jobId: string;
  readonly visit: object;
  readonly session: object;
  pending: boolean;
  confirmation: string | null;
}

type RecoveryHandoff = (
  locator: InteractiveAgentRunRecoveryLocator,
  ownership: { readonly token: InteractiveAgentRunRecoveryRequestToken; readonly isCurrent: () => boolean },
) => boolean;

/** Explicit checkpoint reads retain redacted projections and retire publication without cancelling native reads. */
export function useInteractiveRunCheckpointReview(
  open: boolean,
  jobs: readonly AutomationJobRecord[],
  getVisit: () => object | null,
  handoff: RecoveryHandoff,
  onDelivered: () => void,
  onDeleted?: () => void,
) {
  const sessionRef = useRef<object | null>(null);
  const requestRef = useRef<ReviewRequest | null>(null);
  const originRef = useRef<{ readonly request: ReviewRequest; readonly trigger: WeakRef<HTMLElement> } | null>(null);
  const [review, setReview] = useState<InteractiveRunCheckpointReviewState | null>(null);

  useLayoutEffect(() => {
    const session = open ? {} : null;
    sessionRef.current = session;
    requestRef.current = null;
    originRef.current = null;
    setReview(null);
    return () => {
      if (sessionRef.current === session) sessionRef.current = null;
      requestRef.current = null;
      originRef.current = null;
    };
  }, [open]);

  const isCurrent = useCallback((request: ReviewRequest) => requestRef.current === request
    && sessionRef.current === request.session && getVisit() === request.visit, [getVisit]);

  const beginRequest = useCallback((jobId: string): ReviewRequest | null => {
    const session = sessionRef.current;
    const visit = getVisit();
    if (session === null || visit === null) return null;
    const request = { jobId, session, visit, pending: true, confirmation: null };
    requestRef.current = request;
    return request;
  }, [getVisit]);

  const read = useCallback(async (request: ReviewRequest, keepCaptured: boolean) => {
    setReview((current) => isCurrent(request) ? ({ captureOwner: request, jobId: request.jobId, loading: true, handoffPending: false,
      unavailable: false, requiresRefresh: false, feedback: null,
      deletion: keepCaptured && current?.jobId === request.jobId && current.deletion && current.deletion.status !== 'confirm'
        ? current.deletion : null,
      snapshot: keepCaptured && current?.jobId === request.jobId ? current.snapshot : null }) : current);
    try {
      const loaded = await automationJobsDatabase.loadInteractiveRunJob(request.jobId);
      if (!isCurrent(request)) return;
      const snapshot = loaded.status === 'loaded'
        ? projectInteractiveRunCheckpointReview(loaded.run, request.jobId, Date.now()) : null;
      setReview((current) => isCurrent(request) ? {
        captureOwner: request, jobId: request.jobId, loading: false, handoffPending: false,
        snapshot, unavailable: snapshot === null, requiresRefresh: false, feedback: null,
        deletion: current?.deletion ? { ...current.deletion, checked: loaded.status } : null,
      } : current);
    } catch {
      if (isCurrent(request)) setReview((current) => isCurrent(request) && current?.jobId === request.jobId
        ? { ...current, loading: false, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.readFailed,
          deletion: current.deletion ? { ...current.deletion, checked: 'failed' } : null,
          requiresRefresh: true } : current);
    } finally { if (isCurrent(request)) request.pending = false; }
  }, [isCurrent]);

  const openReview = useCallback((jobId: string, trigger: HTMLElement) => {
    const request = beginRequest(jobId);
    if (!request) return;
    originRef.current = { request, trigger: new WeakRef(trigger) };
    void read(request, false);
  }, [beginRequest, read]);

  const closeReview = useCallback(() => {
    requestRef.current = null;
    setReview(null);
  }, []);

  const retire = useCallback(() => {
    requestRef.current = null;
    originRef.current = null;
    setReview(null);
  }, []);

  const restoreFocus = useCallback((fallback: () => void) => {
    const origin = originRef.current;
    originRef.current = null;
    if (!origin || sessionRef.current !== origin.request.session || getVisit() !== origin.request.visit) return;
    const trigger = origin.trigger.deref();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else fallback();
  }, [getVisit]);

  const refresh = useCallback(() => {
    if (!review || requestRef.current?.pending) return;
    const request = beginRequest(review.jobId);
    if (request) void read(request, true);
  }, [beginRequest, read, review]);

  const beginDelete = useCallback(() => {
    const request = requestRef.current;
    const snapshot = review?.snapshot;
    if (!request || !isCurrent(request) || request.pending || !review || !snapshot || review.captureOwner !== request || review.requiresRefresh
      || review.loading || review.handoffPending) return;
    request.confirmation = snapshot.checkpointDigest;
    setReview((current) => isCurrent(request) && current?.snapshot === snapshot ? {
      ...current, deletion: { status: 'confirm', checkpointDigest: snapshot.checkpointDigest,
        updatedAt: snapshot.updatedAt, checked: null },
    } : current);
  }, [isCurrent, review]);

  const cancelDelete = useCallback(() => {
    const request = requestRef.current;
    if (!request || request.pending || !isCurrent(request) || review?.captureOwner !== request) return;
    request.confirmation = null;
    setReview((current) => isCurrent(request) && current?.deletion?.status === 'confirm'
      ? { ...current, deletion: null } : current);
  }, [isCurrent, review]);

  const confirmDelete = useCallback(async () => {
    const request = requestRef.current;
    const snapshot = review?.snapshot;
    if (!request || !isCurrent(request) || request.pending || !review || !snapshot || review.captureOwner !== request || review.requiresRefresh
      || review.deletion?.status !== 'confirm' || request.confirmation !== snapshot.checkpointDigest
      || review.deletion.checkpointDigest !== snapshot.checkpointDigest) return;
    request.confirmation = null;
    request.pending = true;
    let deleted = false;
    setReview((current) => isCurrent(request) && current?.deletion
      ? { ...current, deletion: { ...current.deletion, status: 'pending' }, feedback: null } : current);
    try {
      const result = await automationJobsDatabase.deleteInteractiveRunJob(snapshot.jobId, snapshot.checkpointDigest);
      if (!isCurrent(request)) return;
      setReview((current) => isCurrent(request) && current?.deletion ? {
        ...current, requiresRefresh: true,
        deletion: { ...current.deletion, status: result.status },
      } : current);
      deleted = result.status === 'deleted';
    } catch {
      if (isCurrent(request)) setReview((current) => isCurrent(request) && current?.deletion ? {
        ...current, requiresRefresh: true, deletion: { ...current.deletion, status: 'unconfirmed' },
      } : current);
    } finally { if (isCurrent(request)) request.pending = false; }
    if (deleted && isCurrent(request)) onDeleted?.();
  }, [isCurrent, onDeleted, review]);

  const openRecovery = useCallback(async () => {
    const capturedRequest = requestRef.current;
    const snapshot = review?.snapshot;
    if (!capturedRequest || !isCurrent(capturedRequest) || capturedRequest.pending ||
      !review || review.captureOwner !== capturedRequest || !snapshot || !snapshot.canOpenRecovery || review.requiresRefresh
      || review.loading || review.handoffPending) return;
    if (review.deletion?.status === 'confirm') return;
    const request = beginRequest(snapshot.jobId);
    if (!request) return;
    const token = beginInteractiveAgentRunRecoveryRequest();
    const ownsHandoff = () => isCurrent(request) && isInteractiveAgentRunRecoveryRequestCurrent(token);
    setReview((current) => ownsHandoff() && current?.jobId === request.jobId
      ? { ...current, handoffPending: true, feedback: null } : current);
    let attempted = false;
    try {
      const verified = await automationJobsDatabase.loadInteractiveRunForExplicitResume(
        snapshot.jobId, snapshot.checkpointDigest, true,
      );
      if (!ownsHandoff()) return;
      if (verified.status !== 'loaded') {
        const unavailable = verified.status !== 'conflict';
        setReview((current) => ownsHandoff() && current?.jobId === request.jobId ? {
          ...current, snapshot: unavailable ? null : current.snapshot, unavailable,
          requiresRefresh: true, feedback: unavailable ? INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.unavailable
            : INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.changed,
        } : current);
        return;
      }
      if (verified.run.job.id !== snapshot.jobId
        || verified.run.checkpoint.checkpointDigest !== snapshot.checkpointDigest) {
        setReview((current) => ownsHandoff() && current?.jobId === request.jobId
          ? { ...current, requiresRefresh: true, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.changed } : current);
        return;
      }
      if (!interactiveRunCheckpointCanOpenRecovery(verified.run)) {
        setReview((current) => ownsHandoff() && current?.jobId === request.jobId
          ? { ...current, requiresRefresh: true, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.blocked } : current);
        return;
      }
      attempted = true;
      const delivered = handoff({ jobId: snapshot.jobId, checkpointDigest: snapshot.checkpointDigest,
        authorityGranted: false }, { token, isCurrent: ownsHandoff });
      if (!ownsHandoff()) return;
      if (!delivered) {
        setReview((current) => ownsHandoff() && current?.jobId === request.jobId
          ? { ...current, requiresRefresh: true, feedback: INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.handoffUnconfirmed } : current);
        return;
      }
      retire();
      onDelivered();
    } catch {
      if (ownsHandoff()) setReview((current) => ownsHandoff() && current?.jobId === request.jobId
        ? { ...current, requiresRefresh: true, feedback: attempted ? INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.handoffUnconfirmed
          : INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.verifyFailed } : current);
    } finally {
      if (isCurrent(request)) {
        request.pending = false;
        setReview((current) => isCurrent(request) && current?.jobId === request.jobId
          ? { ...current, handoffPending: false } : current);
      }
    }
  }, [beginRequest, handoff, isCurrent, onDelivered, retire, review]);

  const snapshot = review?.snapshot;
  const currentJob = snapshot ? jobs.find((job) => job.id === snapshot.jobId) : null;
  const stale = Boolean(snapshot && (!currentJob || currentJob.updatedAt !== snapshot.updatedAt));
  return { review, stale, openReview, closeReview, retire, refresh, openRecovery, restoreFocus,
    beginDelete, cancelDelete, confirmDelete };
}
