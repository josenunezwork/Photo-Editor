import { automationJobOutcomeLabel, automationJobHasSkippedPhotos, JOB_OUTCOME_COPY, openAutomationJobSkippedPhotos } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import type {
  AutomationJobRecord,
  AutomationJobStatus,
} from '@/lib/automation/project/jobs/index';
import type { AutomationJobsHydrationState } from '@/state/automationJobsStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

import {
  automationJobBatchProgress,
  automationJobDisplayName,
  automationJobSelectedTargetCount,
} from './automationJobsViewModel';
import { automationJobLateCancelNotice } from './automationJobsDialogModel';
import { AutomationJobLiveRegion } from './AutomationJobLiveRegion';
import { AUTOMATION_CURRENT_RUN_COPY, AUTOMATION_CURRENT_RUN_STALE_COPY, AUTOMATION_CURRENT_RUN_TITLE } from './automationCurrentRunCopy';
import { BatchTreatmentJourney } from '@/ui/automation/shared/BatchTreatmentJourney';

export interface AutomationCurrentRunProps {
  /** The enqueue acknowledgement is correlation only; Jobs owns live state. */
  jobId: string;
}

export type AutomationCurrentRunPresentation =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'missing' }
  | {
      kind: 'available';
      category: 'queued' | 'running' | 'paused' | 'attention' | 'terminal';
      completed: number | null;
      exported: number | null;
      processed: number | null;
      /** Whose run this is; the narration channel says so before it reports. */
      jobName: string;
      journeyComplete: boolean;
      lateCancelNotice: string | null;
      liveStatus: string;
      selected: number | null;
      skipped: number | null;
      status: AutomationJobStatus;
      statusLabel: string;
      /** Target count the progress is measured against; `0` when unknown. */
      total: number;
    };

function currentRunCategory(
  status: AutomationJobStatus,
): Extract<
  AutomationCurrentRunPresentation,
  { kind: 'available' }
>['category'] {
  if (status === 'queued' || status === 'running' || status === 'paused')
    return status;
  if (status === 'interrupted' || status === 'failed') return 'attention';
  return 'terminal';
}

/**
 * A queued receipt is intentionally small and can be stale or deduplicated.
 * Derive everything operational from the read-only Jobs cache keyed by its ID.
 */
export function automationCurrentRunPresentation(
  job: AutomationJobRecord | null,
  hydrationState: AutomationJobsHydrationState,
): AutomationCurrentRunPresentation {
  if (job === null) {
    if (hydrationState === 'error') return { kind: 'error' };
    return hydrationState === 'idle' || hydrationState === 'loading'
      ? { kind: 'loading' }
      : { kind: 'missing' };
  }
  const progress = automationJobBatchProgress(job);
  return {
    kind: 'available',
    category: currentRunCategory(job.status),
    completed: progress?.completed ?? null,
    exported: progress?.exported ?? null,
    processed: progress?.processed ?? null,
    jobName: automationJobDisplayName(job),
    journeyComplete: job.status === 'succeeded',
    lateCancelNotice: automationJobLateCancelNotice(job),
    // A finished run's outcome already carries its photo counts.
    liveStatus: progress && job.status !== 'succeeded'
      ? `${automationJobOutcomeLabel(job)}. ${AUTOMATION_CURRENT_RUN_COPY.progress(progress)}.`
      : automationJobOutcomeLabel(job),
    selected: automationJobSelectedTargetCount(job),
    skipped: progress?.skipped ?? null,
    status: job.status,
    statusLabel: automationJobOutcomeLabel(job),
    total: progress?.total ?? 0,
  };
}

function categoryClass(
  category: Extract<
    AutomationCurrentRunPresentation,
    { kind: 'available' }
  >['category'],
): string {
  if (category === 'attention')
    return 'border-warn-border bg-warn-surface text-primary';
  if (category === 'terminal')
    return 'border-border bg-panel-raised text-secondary';
  if (category === 'running')
    return 'border-transparent bg-control-fill text-primary';
  if (category === 'paused')
    return 'border-warn-border bg-warn-surface text-primary';
  return 'border-border bg-panel-raised text-secondary';
}

/** Recipe runs cannot imply a canary review merely by reaching the Run step. */
export function automationCurrentRunWorkflow(job: AutomationJobRecord | null): 'reviewed' | 'recipe' {
  return job?.plan.plannerProvenance || job?.plan.attachments.some(attachment => attachment.kind === 'project-document' && attachment.approvedCanary)
    || job?.plan.goalEnvelopeSnapshot ? 'reviewed' : 'recipe';
}

/** A compact, read-only receipt follow-up. Jobs remains the only control surface. */
export function AutomationCurrentRun({ jobId }: AutomationCurrentRunProps) {
  const hydrationState = useAutomationJobsStore(
    (state) => state.hydrationState,
  );
  const refreshError = useAutomationJobsStore((state) => state.refreshError);
  const job = useAutomationJobsStore(
    (state) => state.jobs.find((candidate) => candidate.id === jobId) ?? null,
  );
  const presentation = automationCurrentRunPresentation(job, hydrationState);

  if (presentation.kind === 'loading') {
    return (
      <div className="grid gap-5">
        <section
          className="rounded-floating bg-control-fill p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-[13px] font-semibold leading-5"
            id="automation-current-run-title"
          >
            {AUTOMATION_CURRENT_RUN_TITLE}
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-secondary"
            role="status"
          >
            {AUTOMATION_CURRENT_RUN_COPY.loading}
          </p>
        </section>
      </div>
    );
  }

  if (presentation.kind === 'missing') {
    return (
      <div className="grid gap-5">
        <section
          className="rounded border border-warn-border bg-warn-surface p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-[13px] font-semibold leading-5"
            id="automation-current-run-title"
          >
            {AUTOMATION_CURRENT_RUN_TITLE}
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-primary"
            role="status"
          >
            {AUTOMATION_CURRENT_RUN_COPY.missing}
          </p>
        </section>
      </div>
    );
  }

  if (presentation.kind === 'error') {
    return (
      <div className="grid gap-5">
        <section
          className="rounded border border-warn-border bg-warn-surface p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-[13px] font-semibold leading-5"
            id="automation-current-run-title"
          >
            {AUTOMATION_CURRENT_RUN_TITLE}
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-primary"
            role="status"
          >
            {AUTOMATION_CURRENT_RUN_COPY.error}
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      {automationCurrentRunWorkflow(job) === 'reviewed' ? (
        <BatchTreatmentJourney
          workflow="reviewed"
          complete={presentation.journeyComplete}
          current="run"
          targetCount={presentation.selected}
        />
      ) : null}
      <section
        className={'rounded border p-4 ' + categoryClass(presentation.category)}
        aria-labelledby="automation-current-run-title"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2
              className="text-[13px] font-semibold leading-5 text-primary"
              id="automation-current-run-title"
            >
              {AUTOMATION_CURRENT_RUN_TITLE}
            </h2>
            {refreshError !== null ? (
              <p
                className="mt-2 rounded border border-warn-border bg-warn-surface px-2 py-1 text-[11px] leading-4 text-primary"
                role="status"
              >
                {AUTOMATION_CURRENT_RUN_STALE_COPY}
              </p>
            ) : null}
            {/*
              Visible status, not a live region. It used to be both, and its
              sentence changes on every completed target, so a 1,000-target
              batch queued up to 1,000 announcements. The spoken channel is now
              the gated one below; this line still shows every number, live.
            */}
            <p className="mt-1 text-[12px] leading-5">
              {presentation.liveStatus}
            </p>
            {presentation.lateCancelNotice ? (
              <p className="mt-2 text-[12px] leading-5 text-secondary">
                {presentation.lateCancelNotice}
              </p>
            ) : null}
            <AutomationJobLiveRegion
              completed={presentation.completed ?? 0}
              jobName={presentation.jobName}
              message={presentation.liveStatus}
              status={presentation.status}
              total={presentation.total}
            />
          </div>
        </div>
        {job && automationJobHasSkippedPhotos(job) ? <button type="button"
          className="btn btn-quiet focus-ring mo-press mt-3 min-h-11 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
          onClick={() => openAutomationJobSkippedPhotos(job.id)}>{JOB_OUTCOME_COPY.reviewSkipped}</button> : null}
        {presentation.category !== 'terminal' ? (
          <p className="mt-3 text-[11px] leading-4 text-secondary">
            {presentation.category === 'attention' ? AUTOMATION_CURRENT_RUN_COPY.stopped
              : [...(presentation.completed === null ? [AUTOMATION_CURRENT_RUN_COPY.waiting] : []), AUTOMATION_CURRENT_RUN_COPY.controls].join(' ')}
          </p>
        ) : null}
      </section>
    </div>
  );
}
