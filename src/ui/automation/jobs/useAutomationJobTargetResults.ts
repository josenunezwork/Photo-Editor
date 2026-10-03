import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type {
  AutomationJobTargetResultsReadResult,
  AutomationJobTargetResultsSnapshot,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { saveTextFile } from '@/lib/export/encode';

import {
  AUTOMATION_JOB_TARGET_RESULTS_COPY,
  automationJobTargetResultsDownloadRequested,
  automationJobTargetResultsUnavailable,
} from './automationJobTargetResultsCopy';
import { serializeAutomationJobTargetResultsSnapshotCsv } from './automationJobTargetResults';

export interface AutomationJobTargetResultsReview {
  readonly jobId: string;
  readonly loading: boolean;
  readonly result: AutomationJobTargetResultsReadResult | null;
  readonly error: string | null;
}

interface TargetResultsRequest {
  readonly jobId: string;
  readonly visit: object;
  readonly session: object;
  readonly trigger: WeakRef<HTMLElement> | null;
  readonly controller: AbortController;
}

function requestSnapshotDownload(snapshot: AutomationJobTargetResultsSnapshot): string {
  let deliveryAttempted = false;
  try {
    const csv = serializeAutomationJobTargetResultsSnapshotCsv(snapshot);
    if (csv.rowCount === 0) return AUTOMATION_JOB_TARGET_RESULTS_COPY.noDownload;
    const filename = `gimpshop-job-${snapshot.jobId}-target-results.csv`;
    // The helper can throw after clicking its anchor; an attempted delivery
    // cannot honestly become a claim that no download was requested.
    deliveryAttempted = true;
    saveTextFile(filename, csv.csv, 'text/csv;charset=utf-8');
    return automationJobTargetResultsDownloadRequested(csv.rowCount);
  } catch {
    return deliveryAttempted ? AUTOMATION_JOB_TARGET_RESULTS_COPY.downloadUnconfirmed
      : AUTOMATION_JOB_TARGET_RESULTS_COPY.preparationFailed;
  }
}

/** Explicit metadata reads and downloads belong to one open Jobs visit and exact request. */
export function useAutomationJobTargetResults(
  open: boolean,
  jobs: readonly AutomationJobRecord[],
  getVisit: () => object | null,
) {
  const sessionRef = useRef<object | null>(null);
  const requestRef = useRef<TargetResultsRequest | null>(null);
  const reviewOriginRef = useRef<TargetResultsRequest | null>(null);
  const [review, setReview] = useState<AutomationJobTargetResultsReview | null>(null);
  const [downloadJobId, setDownloadJobId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ readonly jobId: string; readonly text: string } | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<string | null>(null);

  useLayoutEffect(() => {
    const session = open ? {} : null;
    sessionRef.current = session;
    requestRef.current?.controller.abort();
    requestRef.current = null;
    reviewOriginRef.current = null;
    setReview(null);
    setDownloadJobId(null);
    setFeedback(null);
    setReviewFeedback(null);
    return () => {
      if (sessionRef.current === session) sessionRef.current = null;
      requestRef.current?.controller.abort();
      requestRef.current = null;
      reviewOriginRef.current = null;
    };
  }, [open]);

  const isCurrent = useCallback((request: TargetResultsRequest) =>
    requestRef.current === request && sessionRef.current === request.session
      && getVisit() === request.visit, [getVisit]);

  const beginRequest = useCallback((jobId: string, trigger: HTMLElement | null) => {
    const visit = getVisit();
    const session = sessionRef.current;
    if (visit === null || session === null) return null;
    requestRef.current?.controller.abort();
    const request = { jobId, visit, session, trigger: trigger ? new WeakRef(trigger) : null,
      controller: new AbortController() };
    requestRef.current = request;
    return request;
  }, [getVisit]);

  const readReview = useCallback(async (request: TargetResultsRequest, keepCaptured: boolean) => {
    setDownloadJobId(null);
    setReviewFeedback(null);
    setReview((current) => ({ jobId: request.jobId, loading: true,
      result: keepCaptured && current?.jobId === request.jobId ? current.result : null, error: null }));
    try {
      const result = await automationJobsDatabase.readTargetResultsSnapshot(request.jobId, request.controller.signal);
      if (!isCurrent(request)) return;
      if (result.status === 'available' && result.snapshot.jobId !== request.jobId) {
        setReview({ jobId: request.jobId, loading: false, result: { status: 'corrupt-job' }, error: null });
        return;
      }
      setReview({ jobId: request.jobId, loading: false, result, error: null });
    } catch {
      if (isCurrent(request)) setReview((current) => ({
        jobId: request.jobId, loading: false,
        result: keepCaptured && current?.jobId === request.jobId ? current.result : null,
        error: AUTOMATION_JOB_TARGET_RESULTS_COPY.readFailed,
      }));
    }
  }, [isCurrent]);

  const openReview = useCallback((jobId: string, trigger: HTMLElement) => {
    const request = beginRequest(jobId, trigger);
    if (!request) return;
    reviewOriginRef.current = request;
    void readReview(request, false);
  }, [beginRequest, readReview]);

  const closeReview = useCallback(() => {
    requestRef.current?.controller.abort();
    requestRef.current = null;
    setReview(null);
    setReviewFeedback(null);
  }, []);

  const retire = useCallback(() => {
    requestRef.current?.controller.abort();
    requestRef.current = null;
    reviewOriginRef.current = null;
    setReview(null);
    setDownloadJobId(null);
    setFeedback(null);
    setReviewFeedback(null);
  }, []);

  const restoreReviewFocus = useCallback((fallback: () => void) => {
    const origin = reviewOriginRef.current;
    reviewOriginRef.current = null;
    if (!origin || sessionRef.current !== origin.session || getVisit() !== origin.visit) return;
    const trigger = origin.trigger?.deref();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else fallback();
  }, [getVisit]);

  const refreshReview = useCallback(() => {
    if (!review || review.loading) return;
    const request = beginRequest(review.jobId, null);
    if (request) void readReview(request, true);
  }, [beginRequest, readReview, review]);

  const downloadDirect = useCallback(async (jobId: string, trigger: HTMLElement) => {
    const request = beginRequest(jobId, trigger);
    if (!request) return;
    setDownloadJobId(jobId);
    setFeedback(null);
    let readCompleted = false;
    try {
      const result = await automationJobsDatabase.readTargetResultsSnapshot(jobId, request.controller.signal);
      readCompleted = true;
      if (!isCurrent(request) || request.jobId !== jobId) return;
      const text = result.status !== 'available' ? automationJobTargetResultsUnavailable(result)
        : result.snapshot.jobId !== jobId ? AUTOMATION_JOB_TARGET_RESULTS_COPY.corruptJob
          : requestSnapshotDownload(result.snapshot);
      if (isCurrent(request) && request.jobId === jobId) setFeedback({ jobId, text });
    } catch {
      if (isCurrent(request) && request.jobId === jobId) {
        setFeedback({ jobId, text: readCompleted
          ? AUTOMATION_JOB_TARGET_RESULTS_COPY.downloadUnconfirmed : AUTOMATION_JOB_TARGET_RESULTS_COPY.readFailed });
      }
    } finally {
      if (isCurrent(request)) setDownloadJobId(null);
    }
  }, [beginRequest, isCurrent]);

  const downloadCaptured = useCallback(() => {
    const request = requestRef.current;
    if (!review || review.loading || review.result?.status !== 'available'
      || !request || request.jobId !== review.jobId || !isCurrent(request)) return;
    try {
      const text = requestSnapshotDownload(review.result.snapshot);
      if (isCurrent(request) && request.jobId === review.jobId) setReviewFeedback(text);
    }
    catch { if (isCurrent(request)) setReviewFeedback(AUTOMATION_JOB_TARGET_RESULTS_COPY.downloadUnconfirmed); }
  }, [isCurrent, review]);

  const snapshot = review?.result?.status === 'available' ? review.result.snapshot : null;
  const durableJob = snapshot ? jobs.find((job) => job.id === snapshot.jobId) : null;
  const stale = snapshot !== null && (!durableJob || durableJob.updatedAt !== snapshot.updatedAt);
  return { review, stale, feedback, reviewFeedback, downloadJobId, openReview, closeReview,
    refreshReview, downloadDirect, downloadCaptured, restoreReviewFocus, retire };
}
