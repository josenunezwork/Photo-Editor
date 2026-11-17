import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  readBatchResultPreviewsForJob,
  type BatchResultPreviewRecord,
} from '@/lib/automation/project/jobs/batchResultPreviews';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type {
  AutomationJobTargetResultsReadResult,
  AutomationJobTargetResultsSnapshot,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { saveTextFile } from '@/lib/export/encode';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { useLibraryStore } from '@/state/libraryStore';

import {
  AUTOMATION_JOB_TARGET_RESULTS_COPY,
  automationJobTargetResultsDownloadRequested,
  automationJobMatchingTargetResultsDownloadRequested,
  automationJobTargetResultsUnavailable,
} from './automationJobTargetResultsCopy';
import { serializeAutomationJobTargetResultsSnapshotCsv } from './automationJobTargetResults';
import type { TargetReviewCriteria } from '@/ui/automation/jobs/target-review-lazy/targetReviewModel';

export interface BatchTargetNativeSource {
  readonly width: number;
  readonly height: number;
  readonly beforeTileId?: string;
  readonly afterTileId?: string;
}

export interface AutomationJobTargetResultsReview {
  readonly jobId: string;
  readonly attentionOnly?: boolean;
  readonly loading: boolean;
  readonly result: AutomationJobTargetResultsReadResult | null;
  readonly error: string | null;
  readonly previews?: ReadonlyMap<number, BatchResultPreviewRecord>;
  readonly fallbackBeforeUrls?: ReadonlyMap<number, string>;
  readonly targetSources?: ReadonlyMap<number, BatchTargetNativeSource>;
}

interface TargetResultsRequest {
  readonly jobId: string;
  readonly attentionOnly?: boolean;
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
  const liveReviewRef = useRef<AutomationJobTargetResultsReview | null>(null);
  const matchingExportRef = useRef<object | null>(null);
  const [review, setReview] = useState<AutomationJobTargetResultsReview | null>(null);
  const [downloadJobId, setDownloadJobId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ readonly jobId: string; readonly text: string } | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<string | null>(null);

  useLayoutEffect(() => {
    liveReviewRef.current = review;
    matchingExportRef.current = null;
    return () => { liveReviewRef.current = null; matchingExportRef.current = null; };
  }, [review]);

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

  const beginRequest = useCallback((jobId: string, trigger: HTMLElement | null, attentionOnly = false) => {
    const visit = getVisit();
    const session = sessionRef.current;
    if (visit === null || session === null) return null;
    requestRef.current?.controller.abort();
    const request = { jobId, attentionOnly, visit, session, trigger: trigger ? new WeakRef(trigger) : null,
      controller: new AbortController() };
    requestRef.current = request;
    return request;
  }, [getVisit]);

  const readReview = useCallback(async (request: TargetResultsRequest, keepCaptured: boolean) => {
    setDownloadJobId(null);
    setReviewFeedback(null);
    setReview((current) => ({ jobId: request.jobId, attentionOnly: request.attentionOnly, loading: true,
      result: keepCaptured && current?.jobId === request.jobId ? current.result : null,
      previews: keepCaptured && current?.jobId === request.jobId ? current.previews : undefined,
      fallbackBeforeUrls: keepCaptured && current?.jobId === request.jobId ? current.fallbackBeforeUrls : undefined,
      error: null }));
    try {
      const [result, previews] = await Promise.all([
        automationJobsDatabase.readTargetResultsSnapshot(request.jobId, request.controller.signal),
        readBatchResultPreviewsForJob(request.jobId, request.controller.signal),
      ]);
      if (!isCurrent(request)) return;
      const validatedResult: AutomationJobTargetResultsReadResult = result.status === 'available'
        && result.snapshot.jobId !== request.jobId ? { status: 'corrupt-job' } : result;
      setReview((current) => ({ jobId: request.jobId, attentionOnly: request.attentionOnly, loading: false,
        result: keepCaptured && validatedResult.status !== 'available' && current?.jobId === request.jobId
          ? current.result : validatedResult,
        previews,
        error: keepCaptured && validatedResult.status !== 'available' ? automationJobTargetResultsUnavailable(validatedResult) : null }));
    } catch {
      if (isCurrent(request)) setReview((current) => ({
        jobId: request.jobId, attentionOnly: request.attentionOnly, loading: false,
        result: keepCaptured && current?.jobId === request.jobId ? current.result : null,
        previews: keepCaptured && current?.jobId === request.jobId ? current.previews : undefined,
        error: AUTOMATION_JOB_TARGET_RESULTS_COPY.readFailed,
      }));
    }
  }, [isCurrent]);

  const openReview = useCallback((jobId: string, trigger: HTMLElement, attentionOnly = false) => {
    const request = beginRequest(jobId, trigger, attentionOnly);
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
    const request = beginRequest(review.jobId, null, review.attentionOnly);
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
    matchingExportRef.current = null;
    const request = requestRef.current;
    if (!review || review.loading || review.result?.status !== 'available'
      || !request || request.jobId !== review.jobId || !isCurrent(request)) return;
    try {
      const text = requestSnapshotDownload(review.result.snapshot);
      if (isCurrent(request) && request.jobId === review.jobId) setReviewFeedback(text);
    }
    catch { if (isCurrent(request)) setReviewFeedback(AUTOMATION_JOB_TARGET_RESULTS_COPY.downloadUnconfirmed); }
  }, [isCurrent, review]);

  const downloadMatching = useCallback((
    snapshot: AutomationJobTargetResultsSnapshot, criteria: TargetReviewCriteria,
  ) => {
    const request = requestRef.current;
    const current = liveReviewRef.current;
    if (!request || !isCurrent(request) || request.jobId !== snapshot.jobId || current?.loading
      || current?.result?.status !== 'available' || current.result.snapshot !== snapshot) return Promise.resolve();
    const operation = {};
    matchingExportRef.current = operation;
    const capturedSnapshot = new WeakRef(snapshot);
    const capturedCriteria = Object.freeze({ query: criteria.query.slice(0, 1_000), filter: criteria.filter });
    const currentExport = () => matchingExportRef.current === operation && isCurrent(request)
      && liveReviewRef.current?.loading === false && liveReviewRef.current.result?.status === 'available'
      && liveReviewRef.current.result.snapshot === capturedSnapshot.deref();
    setReviewFeedback(AUTOMATION_JOB_TARGET_RESULTS_COPY.matchingPreparing);
    const prepare = async () => {
      let deliveryAttempted = false;
      try {
        const model = await import('@/ui/automation/jobs/target-review-lazy/targetReviewModel');
        if (!currentExport()) return;
        const heldSnapshot = capturedSnapshot.deref();
        if (!heldSnapshot) return;
        const csv = model.serializeMatchingTargetReviewCsv(heldSnapshot, capturedCriteria);
        if (!currentExport()) return;
        if (csv.rowCount === 0) { setReviewFeedback(AUTOMATION_JOB_TARGET_RESULTS_COPY.noMatchingDownload); return; }
        deliveryAttempted = true;
        saveTextFile(`gimpshop-job-${heldSnapshot.jobId}-matching-target-results.csv`, csv.csv, 'text/csv;charset=utf-8');
        if (currentExport()) setReviewFeedback(automationJobMatchingTargetResultsDownloadRequested(csv.rowCount));
      } catch {
        if (currentExport()) setReviewFeedback(deliveryAttempted
          ? AUTOMATION_JOB_TARGET_RESULTS_COPY.downloadUnconfirmed : AUTOMATION_JOB_TARGET_RESULTS_COPY.preparationFailed);
      } finally {
        if (matchingExportRef.current === operation) matchingExportRef.current = null;
      }
    };
    return prepare();
  }, [isCurrent]);

  const snapshot = review?.result?.status === 'available' ? review.result.snapshot : null;
  const durableJob = snapshot ? jobs.find((job) => job.id === snapshot.jobId) : null;
  const { fallbackBeforeUrls, targetSources } = (() => {
    if (!durableJob) {
      return {
        fallbackBeforeUrls: undefined,
        targetSources: undefined,
      };
    }
    const projects = useLibraryStore.getState().projects;
    const urls = new Map<number, string>();
    const sources = new Map<number, BatchTargetNativeSource>();
    durableJob.plan.attachments.forEach((attachment, ordinal) => {
      if (attachment.kind !== 'project-document') return;
      const project = projects.find((entry) => entry.id === attachment.projectId);
      const ref = project?.documents.find((entry) => entry.id === attachment.documentRefId);
      if (!ref) return;
      if (isBoundedLocalLibraryThumbnail(ref.thumbnail)) {
        urls.set(ordinal, ref.thumbnail);
      }
      const row = snapshot?.rows[ordinal];
      const superseded = (ref.versions ?? []).some(
        (version) => version.savedAt > durableJob.updatedAt + 5_000,
      );
      let beforeTileId: string | undefined;
      let afterTileId: string | undefined;
      if (
        !superseded
        && row?.status === 'succeeded'
        && ref.source.kind === 'snapshot'
        && ((ref.versions?.length ?? 0) > 0 || Boolean(ref.originalHandle))
      ) {
        afterTileId = ref.source.tileDocumentId;
        if ((ref.versions?.length ?? 0) > 0) {
          const prior = [...(ref.versions ?? [])].sort(
            (left, right) => (right.savedAt - left.savedAt) || right.id.localeCompare(left.id),
          )[0];
          beforeTileId = prior?.tileDocumentId;
        }
      } else if (!superseded && row?.status === 'skipped' && ref.source.kind === 'snapshot') {
        beforeTileId = ref.source.tileDocumentId;
      }
      if (ref.width > 0 && ref.height > 0) {
        sources.set(ordinal, {
          width: ref.width,
          height: ref.height,
          ...(beforeTileId ? { beforeTileId } : {}),
          ...(afterTileId ? { afterTileId } : {}),
        });
      }
    });
    return {
      fallbackBeforeUrls: urls.size > 0 ? urls : undefined,
      targetSources: sources.size > 0 ? sources : undefined,
    };
  })();
  const enrichedReview: AutomationJobTargetResultsReview | null =
    review && ((fallbackBeforeUrls && !review.fallbackBeforeUrls) || (targetSources && !review.targetSources))
      ? {
          ...review,
          ...(fallbackBeforeUrls && !review.fallbackBeforeUrls ? { fallbackBeforeUrls } : {}),
          ...(targetSources && !review.targetSources ? { targetSources } : {}),
        }
      : review;
  const stale = snapshot !== null && (!durableJob || durableJob.updatedAt !== snapshot.updatedAt);
  return { review: enrichedReview, stale, feedback, reviewFeedback, downloadJobId, openReview, closeReview,
    refreshReview, downloadDirect, downloadCaptured, downloadMatching, restoreReviewFocus, retire };
}
