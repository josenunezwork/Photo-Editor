import type {
  AutomationJobRecord,
  AutomationJobStatus,
} from "@/lib/automation/project/jobs/index";
import type { AutomationJobsHydrationState } from "@/state/automationJobsStore";
import { useAutomationJobsStore } from "@/state/automationJobsStore";

import {
  automationJobBatchProgress,
  automationJobLiveStatus,
  automationJobSelectedTargetCount,
  automationJobStatusLabel,
} from "./automationJobsViewModel";
import { BatchTreatmentJourney } from "./BatchTreatmentJourney";

export interface AutomationCurrentRunProps {
  /** The enqueue acknowledgement is correlation only; Jobs owns live state. */
  jobId: string;
}

export type AutomationCurrentRunPresentation =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "missing" }
  | {
      kind: "available";
      category: "queued" | "running" | "paused" | "attention" | "terminal";
      completed: number | null;
      exported: number | null;
      journeyComplete: boolean;
      liveStatus: string;
      selected: number | null;
      skipped: number | null;
      statusLabel: string;
    };

function currentRunCategory(
  status: AutomationJobStatus,
): Extract<
  AutomationCurrentRunPresentation,
  { kind: "available" }
>["category"] {
  if (status === "queued" || status === "running" || status === "paused")
    return status;
  if (status === "interrupted" || status === "failed") return "attention";
  return "terminal";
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
    if (hydrationState === "error") return { kind: "error" };
    return hydrationState === "idle" || hydrationState === "loading"
      ? { kind: "loading" }
      : { kind: "missing" };
  }
  const progress = automationJobBatchProgress(job);
  return {
    kind: "available",
    category: currentRunCategory(job.status),
    completed: progress?.completed ?? null,
    exported: progress?.exported ?? null,
    journeyComplete: job.status === "succeeded",
    liveStatus: automationJobLiveStatus(job),
    selected: automationJobSelectedTargetCount(job),
    skipped: progress?.skipped ?? null,
    statusLabel: automationJobStatusLabel(job.status),
  };
}

function categoryClass(
  category: Extract<
    AutomationCurrentRunPresentation,
    { kind: "available" }
  >["category"],
): string {
  if (category === "attention")
    return "border-yellow-400/35 bg-yellow-400/10 text-yellow-100";
  if (category === "terminal")
    return "border-border bg-panel-raised text-secondary";
  if (category === "running")
    return "border-accent/40 bg-accent/10 text-blue-100";
  if (category === "paused")
    return "border-yellow-400/35 bg-yellow-400/10 text-yellow-100";
  return "border-border bg-panel-raised text-secondary";
}

function count(value: number | null): string {
  return value === null ? "—" : value.toLocaleString();
}

/** A compact, read-only receipt follow-up. Jobs remains the only control surface. */
export function AutomationCurrentRun({ jobId }: AutomationCurrentRunProps) {
  const hydrationState = useAutomationJobsStore(
    (state) => state.hydrationState,
  );
  const job = useAutomationJobsStore(
    (state) => state.jobs.find((candidate) => candidate.id === jobId) ?? null,
  );
  const presentation = automationCurrentRunPresentation(job, hydrationState);

  if (presentation.kind === "loading") {
    return (
      <div className="grid gap-5">
        <BatchTreatmentJourney current="run" />
        <section
          className="rounded border border-border bg-input p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-sm font-semibold"
            id="automation-current-run-title"
          >
            Current Batch Treatment
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-secondary"
            role="status"
          >
            Loading the durable job record…
          </p>
        </section>
      </div>
    );
  }

  if (presentation.kind === "missing") {
    return (
      <div className="grid gap-5">
        <BatchTreatmentJourney current="run" />
        <section
          className="rounded border border-yellow-400/35 bg-yellow-400/10 p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-sm font-semibold"
            id="automation-current-run-title"
          >
            Current Batch Treatment
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-yellow-100"
            role="status"
          >
            This receipt’s durable job is not in the current Jobs list. Open
            Jobs to refresh and review the saved record.
          </p>
        </section>
      </div>
    );
  }

  if (presentation.kind === "error") {
    return (
      <div className="grid gap-5">
        <BatchTreatmentJourney current="run" />
        <section
          className="rounded border border-yellow-400/35 bg-yellow-400/10 p-4"
          aria-labelledby="automation-current-run-title"
        >
          <h2
            className="text-sm font-semibold"
            id="automation-current-run-title"
          >
            Current Batch Treatment
          </h2>
          <p
            className="mt-2 text-[12px] leading-5 text-yellow-100"
            role="status"
          >
            Jobs could not load its durable local records. Open Jobs and retry
            the local refresh; this receipt alone cannot establish the run
            status.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <BatchTreatmentJourney
        complete={presentation.journeyComplete}
        current="run"
        targetCount={presentation.selected}
      />
      <section
        className={"rounded border p-4 " + categoryClass(presentation.category)}
        aria-labelledby="automation-current-run-title"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2
              className="text-sm font-semibold text-primary"
              id="automation-current-run-title"
            >
              Current Batch Treatment
            </h2>
            <p
              aria-atomic="true"
              aria-live="polite"
              className="mt-1 text-[12px] leading-5"
              role="status"
            >
              {presentation.liveStatus}
            </p>
          </div>
          <span className="rounded border border-current/30 px-2 py-1 text-[10px] font-medium">
            {presentation.statusLabel}
          </span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-[12px] sm:grid-cols-4">
          <div>
            <dt className="text-muted">Selected</dt>
            <dd className="mt-0.5 font-medium text-primary">
              {count(presentation.selected)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Completed, Including Skips</dt>
            <dd className="mt-0.5 font-medium text-primary">
              {count(presentation.completed)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Skipped</dt>
            <dd className="mt-0.5 font-medium text-primary">
              {count(presentation.skipped)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Exports</dt>
            <dd className="mt-0.5 font-medium text-primary">
              {count(presentation.exported)}
            </dd>
          </div>
        </dl>
        {presentation.completed === null ? (
          <p className="mt-3 text-[11px] leading-4 text-secondary">
            Per-target counts appear after the runner records its first
            checkpoint.
          </p>
        ) : null}
        <p className="mt-3 text-[11px] leading-4 text-secondary">
          Pause, resume, cancel, recovery, and the final report remain in Jobs.
        </p>
      </section>
    </div>
  );
}
