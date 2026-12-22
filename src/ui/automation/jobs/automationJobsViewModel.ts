import { automationJobOutcomeLabel, JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import {
  CREATIVE_SERIES_JOB_KIND,
  DEFAULT_AUTOMATION_JOBS_POLICY,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
  automationJobNeedsAttention,
  buildAutomationPlanningReceipt,
  type AutomationJobArtifact,
  type AutomationJobRecord,
  type AutomationJobStatus,
} from '@/lib/automation/project/jobs/index';
import { decodeProjectBatchPlan } from '@/lib/automation/project/jobs/projectBatchPlan';
import { validateProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import type { LibraryProject } from '@/lib/library/types';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { durationText } from '@/lib/shell/timeFormat';
import {
  AUTOMATION_JOBS_RESUME_EVIDENCE_UNAVAILABLE_COPY,
  AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY,
  AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY,
  AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY,
  ACTIVITY_COPY,
  automationJobsBatchOutcomeSummary,
} from './automationJobsCopy';

export interface AutomationJobProgress {
  completed: number;
  total: number;
}

export interface AutomationJobBatchProgress {
  completed: number;
  exported: number;
  processed: number;
  skipped: number;
  total: number;
}

export interface AutomationJobThroughput {
  elapsedMs: number;
  estimatedRemainingMs: number | null;
  targetsPerMinute: number | null;
}

export interface AutomationJobSection {
  id: 'attention' | 'running' | 'queued' | 'saved' | 'history';
  label: 'Needs You' | 'Running' | 'Queued' | 'Paused' | 'History';
  jobs: AutomationJobRecord[];
}

/** Interactive checkpoints remain inspectable without enabling background controls. */
export interface InteractiveAgentRunJobPresentation {
  readonly isInteractiveAgentRun: boolean;
  readonly recoveryCopy: string | null;
  /** Generic pause/resume/cancel calls must never target an interactive run. */
  readonly showGenericRunnerControls: boolean;
}

export function interactiveAgentRunJobPresentation(
  job: Pick<AutomationJobRecord, 'plan' | 'status'>,
): InteractiveAgentRunJobPresentation {
  if (job.plan.kind !== 'interactive-agent-run-v1') {
    return Object.freeze({
      isInteractiveAgentRun: false,
      recoveryCopy: null,
      showGenericRunnerControls: true,
    });
  }
  if (job.status === 'interrupted') {
    return Object.freeze({
      isInteractiveAgentRun: true,
      recoveryCopy:
        'Review the saved checkpoint and inspect the document and its history. The checkpoint will not replay automatically.',
      showGenericRunnerControls: false,
    });
  }
  return Object.freeze({
    isInteractiveAgentRun: true,
    recoveryCopy:
      'This run stopped at a safe point. Review its saved local checkpoint; no background runner can replay it.',
    showGenericRunnerControls: false,
  });
}

export interface AutomationJobModelActivity {
  activitySummary: string | null;
  planner: string;
  recipeSummary: string;
  replaySummary: string;
  safetyNotice: string;
}

export interface AutomationJobOutcomeSummary {
  /** A user-facing summary; technical identifiers deliberately stay elsewhere. */
  text: string;
  /** Metrics are final only when a terminal report supplied them. */
  hasMetrics: boolean;
}

/**
 * Safe, display-only projection of optional Project Mission provenance.
 *
 * The scope is revalidated against the current project before any field is
 * surfaced. In particular, this projection deliberately omits document IDs,
 * document names, paths, goal text, and planner/provider material. A title
 * predicate's literal is also redacted: Jobs is an operations surface, not a
 * place to repeat potentially sensitive metadata.
 */
export type AutomationJobMissionScopePresentation =
  | {
      readonly status: 'available';
      readonly targetCount: number;
      readonly representativeOrdinal: number;
      readonly ruleSummary: readonly string[];
    }
  | { readonly status: 'unavailable' };

/**
 * Mission Scope fingerprints are deliberately retained in the durable record
 * for local binding, but never surfaced through the generic technical-details
 * path: their unkeyed derivation can otherwise disclose low-entropy criteria.
 */
export type AutomationJobTechnicalCorrelation =
  | {
      readonly hidden: true;
      readonly message: 'Internal correlation hidden for Mission provenance.';
    }
  | {
      readonly hidden: false;
      readonly dedupeKey: string;
      readonly planFingerprint: string | null;
    };

export function automationJobTechnicalCorrelation(
  job: Pick<AutomationJobRecord, 'dedupeKey' | 'plan'>,
): AutomationJobTechnicalCorrelation {
  if (job.plan.projectMissionScope !== undefined) {
    return Object.freeze({
      hidden: true,
      message: 'Internal correlation hidden for Mission provenance.',
    });
  }
  return Object.freeze({
    hidden: false,
    dedupeKey: job.dedupeKey,
    planFingerprint: automationJobPlanFingerprint(job),
  });
}

function missionScopeComparison(operator: 'eq' | 'gte' | 'lte'): string {
  return operator === 'eq'
    ? 'is'
    : operator === 'gte'
      ? 'is at least'
      : 'is at most';
}

function missionScopeOrderLabel(
  order: 'project-order' | 'rating-desc' | 'added-newest' | 'title-asc',
): string {
  if (order === 'rating-desc') return 'Highest rating first';
  if (order === 'added-newest') return 'Newest added first';
  if (order === 'title-asc') return 'Title A–Z';
  return 'Project order';
}

function missionScopeTitleOperatorLabel(
  operator: 'equals' | 'contains' | 'starts-with' | 'ends-with',
): string {
  if (operator === 'equals') return 'is exactly';
  if (operator === 'starts-with') return 'starts with';
  if (operator === 'ends-with') return 'ends with';
  return 'contains';
}

function missionScopeRuleSummary(
  scope: ReturnType<typeof validateProjectMissionScopeV1>,
): readonly string[] {
  const predicateLines = scope.criteria.predicates.map((predicate) => {
    switch (predicate.field) {
      case 'rating':
        return predicate.operator === 'unset'
          ? 'Rating is unset.'
          : `Rating ${missionScopeComparison(predicate.operator)} ${predicate.value} stars.`;
      // The title value is intentionally never copied to Jobs, even after the
      // closed-record parser has validated it.
      case 'title':
        return `Title ${missionScopeTitleOperatorLabel(predicate.operator)} rule included; literal redacted.`;
      case 'flag':
        return `Flag is ${predicate.value}.`;
      case 'width':
        return `Width ${missionScopeComparison(predicate.operator)} ${predicate.value} px.`;
      case 'height':
        return `Height ${missionScopeComparison(predicate.operator)} ${predicate.value} px.`;
      case 'layer-count':
        return `Layer count ${missionScopeComparison(predicate.operator)} ${predicate.value}.`;
      case 'orientation':
        return `Orientation is ${predicate.value}.`;
      case 'source-kind':
        return `Source kind is ${predicate.value}.`;
      case 'megapixels':
        return `Megapixels ${missionScopeComparison(predicate.operator)} ${predicate.value}.`;
      case 'aspect-ratio':
        return `Aspect ratio ${missionScopeComparison(predicate.operator)} ${predicate.value}.`;
    }
  });
  return Object.freeze([
    scope.criteria.predicates.length === 0
      ? 'All local candidates.'
      : `Match ${scope.criteria.match === 'all' ? 'all' : 'any'} of the frozen local rules.`,
    ...predicateLines,
    `Order: ${missionScopeOrderLabel(scope.criteria.order)}.`,
    scope.criteria.take === null
      ? 'Maximum: all matching local candidates.'
      : `Maximum: ${countNoun(scope.criteria.take, 'match', 'matches')}.`,
  ]);
}

/**
 * The frozen selection remains descriptive provenance only. It never changes
 * job attachments or control availability. A stored scope that cannot be
 * proven current gets a deliberately generic unavailable state instead of
 * stale counts, IDs, or rules.
 */
export function automationJobMissionScopePresentation(
  job: Pick<AutomationJobRecord, 'plan'>,
  currentProject: LibraryProject | null,
): AutomationJobMissionScopePresentation | null {
  if (job.plan.projectMissionScope === undefined) return null;
  try {
    const projectBatch = decodeProjectBatchPlan(job.plan);
    if (
      !projectBatch ||
      !currentProject ||
      projectBatch.projectId !== currentProject.id ||
      projectBatch.projectUpdatedAt !== currentProject.updatedAt
    ) {
      return Object.freeze({ status: 'unavailable' });
    }
    const scope = validateProjectMissionScopeV1(
      job.plan.projectMissionScope,
      currentProject.documents,
    );
    const representativeOrdinal =
      scope.documentRefIds.indexOf(scope.representativeDocumentRefId) + 1;
    if (representativeOrdinal < 1)
      return Object.freeze({ status: 'unavailable' });
    return Object.freeze({
      status: 'available',
      targetCount: scope.selectedTargetCount,
      representativeOrdinal,
      ruleSummary: missionScopeRuleSummary(scope),
    });
  } catch {
    return Object.freeze({ status: 'unavailable' });
  }
}

const STATUS_LABEL: Readonly<Record<AutomationJobStatus, string>> =
  Object.freeze({
    queued: 'Queued',
    running: 'Running',
    paused: 'Paused',
    interrupted: 'Interrupted',
    succeeded: JOB_OUTCOME_COPY.done,
    failed: 'Failed',
    cancelled: 'Stopped',
  });

export function automationJobStatusLabel(status: AutomationJobStatus): string {
  return STATUS_LABEL[status];
}

/** Work that survived a tab or worker loss is deliberately not replayed implicitly. */
export function automationJobInterruptedMessage(
  job: Pick<AutomationJobRecord, 'steps' | 'batchSummary'>,
): string | null {
  const uncertainSteps = job.steps.filter(
    (step) => step.status === 'uncertain',
  );
  // V3 checkpoint recovery confirms no target was in flight. The separate
  // resume message is the truthful, neutral status in that case; do not pair
  // it with a red "effects not confirmed" warning.
  if (
    job.batchSummary?.resumeSafety === 'safe' &&
    job.batchSummary.activeOrdinal === null &&
    uncertainSteps.length === 0
  ) {
    return null;
  }
  if (uncertainSteps.length === 0) {
    return 'This run stopped before completion. Its effects are not confirmed and it will not restart automatically.';
  }
  const names = uncertainSteps.map((step) => step.label).join(', ');
  return `This run stopped during ${names}. Its effects are not confirmed and it will not restart automatically.`;
}

/** What to do before another run when this one's effects are not confirmed. */
export const AUTOMATION_JOB_REVIEW_FIRST_COPY = 'Review the project before starting another run.';

/** Uncertainty applies equally to failed/cancelled runs: an external export may already exist. */
export function automationJobUncertaintyMessage(
  job: Pick<AutomationJobRecord, 'steps'>,
): string | null {
  const uncertainSteps = job.steps.filter(
    (step) => step.status === 'uncertain',
  );
  if (uncertainSteps.length === 0) return null;
  const names = uncertainSteps.map((step) => step.label).join(', ');
  return `Effects or exports from ${names} are not confirmed. ${AUTOMATION_JOB_REVIEW_FIRST_COPY}`;
}

export function automationJobProgress(
  job: Pick<AutomationJobRecord, 'steps'>,
): AutomationJobProgress {
  const total = job.steps.length;
  const completed = job.steps.filter(
    (step) =>
      step.status === 'succeeded' ||
      step.status === 'failed' ||
      step.status === 'skipped',
  ).length;
  return { completed, total };
}

/**
 * Project batches, creative series and look rollouts checkpoint target work
 * independently of coarse plan steps. Records without a summary retain their
 * step-only display.
 */
export function automationJobBatchProgress(
  job: Pick<AutomationJobRecord, 'batchSummary' | 'plan' | 'steps'>,
): AutomationJobBatchProgress | null {
  const summary = job.batchSummary;
  if (
    !summary ||
    (job.plan.kind !== 'project-batch-v1' &&
      job.plan.kind !== CREATIVE_SERIES_JOB_KIND &&
      job.plan.kind !== PROJECT_LOOK_ROLLOUT_JOB_KIND)
  ) return null;
  return {
    completed: summary.completed,
    exported: summary.exported,
    processed: summary.processed,
    skipped: summary.skipped,
    total: summary.total,
  };
}

/** Every settled target is either processed or skipped; the label keeps that distinction visible. */
export function automationJobBatchProgressLabel(
  progress: Pick<AutomationJobBatchProgress, 'completed' | 'processed' | 'skipped' | 'total'>,
): string {
  return `${countText(progress.completed)} of ${countNoun(progress.total, 'photo')} settled: ${progress.processed} processed · ${progress.skipped} skipped`;
}

/**
 * This deliberately uses only durable wall-clock boundaries. It describes
 * observed serial browser throughput, never a provider or parallelism claim.
 * Only a running job has a time left: a paused or stopped one is not getting any closer.
 */
export function automationJobThroughput(
  job: Pick<AutomationJobRecord, 'attempts' | 'status'>,
  progress: Pick<AutomationJobBatchProgress, 'completed' | 'total'>,
  now = Date.now(),
): AutomationJobThroughput | null {
  if (job.status !== 'running') return null;
  if (progress.completed < 1 || progress.total <= progress.completed)
    return null;
  const elapsedMs = automationJobActiveElapsedMs(job, now);
  if (elapsedMs === null) return null;
  if (elapsedMs < 1_000) return null;
  const targetsPerMinute = progress.completed / (elapsedMs / 60_000);
  if (!Number.isFinite(targetsPerMinute) || targetsPerMinute <= 0) return null;
  return {
    elapsedMs,
    targetsPerMinute,
    estimatedRemainingMs: Math.ceil(
      ((progress.total - progress.completed) / targetsPerMinute) * 60_000,
    ),
  };
}

/**
 * Attempts are the only durable execution clock. Queue delays and a voluntary
 * pause are deliberately excluded from an observed processing-rate claim.
 */
export function automationJobActiveElapsedMs(
  job: Pick<AutomationJobRecord, 'attempts'>,
  now = Date.now(),
): number | null {
  if (job.attempts.length === 0) return null;
  const elapsedMs = job.attempts.reduce(
    (total, attempt) =>
      total + Math.max(0, (attempt.endedAt ?? now) - attempt.startedAt),
    0,
  );
  return elapsedMs > 0 ? elapsedMs : null;
}

export function formatAutomationJobDuration(durationMs: number): string {
  return durationText(durationMs);
}

export function formatAutomationJobRate(targetsPerMinute: number): string {
  const rounded = Math.round(targetsPerMinute * 10) / 10;
  if (targetsPerMinute > 0 && rounded < 1) {
    return `1 photo every ${formatAutomationJobDuration(60_000 / targetsPerMinute)}`;
  }
  return `${rounded.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${rounded === 1 ? 'photo' : 'photos'} a minute`;
}

/**
 * A project batch can be intentionally narrowed before it is queued. Its
 * project-document attachments are the durable, selected target set—not the
 * project’s current document count, which may have changed since approval.
 */
export function automationJobSelectedTargetCount(
  job: Pick<AutomationJobRecord, 'plan'>,
): number | null {
  if (job.plan.target.kind !== 'project') return null;
  return new Set(
    job.plan.attachments
      .filter((attachment) => attachment.kind === 'project-document')
      .map((attachment) => attachment.documentRefId),
  ).size;
}

/**
 * AI Treatment jobs encode a short, deterministic plan marker in their
 * per-invocation dedupe key. Older and non-treatment jobs intentionally have
 * no marker. Parse only the bounded canonical suffix so arbitrary legacy
 * dedupe keys never become user-facing metadata.
 */
export function automationJobPlanFingerprint(
  job: Pick<AutomationJobRecord, 'dedupeKey'>,
): string | null {
  const match =
    /^project-enqueue-[A-Za-z0-9_-]{8,96}--(project-plan-[0-9a-f]{8})$/.exec(
      job.dedupeKey,
    );
  return match?.[1] ?? null;
}

/** Reported planner labels are correlation metadata, not provider authentication. */
export function automationJobPlannerLine(
  job: Pick<AutomationJobRecord, 'plan'>,
): string | null {
  const provenance = job.plan.plannerProvenance;
  if (!provenance) return null;
  const role =
    provenance.plannerRole === 'fast'
      ? 'Fast Plan'
      : provenance.plannerRole === 'reasoning'
        ? 'Detailed Plan'
        : 'Imported Plan';
  return `Unverified Reported Planner: ${role} · ${provenance.providerLabel} · ${provenance.modelLabel}`;
}

export function automationJobPlannerTechnicalDetails(
  job: Pick<AutomationJobRecord, 'plan'>,
): {
  fingerprint: string;
  plannedAt: string;
  source: string;
  intent: string;
  role: string;
} | null {
  const provenance = job.plan.plannerProvenance;
  // A Mission-scoped plan can bind the planner fingerprint to a private goal
  // and exact target set. Retain it in the durable record, but keep it out of
  // the same interface that already hides Mission dedupe correlation.
  if (!provenance || job.plan.projectMissionScope !== undefined) return null;
  return {
    fingerprint: provenance.planFingerprint,
    plannedAt: provenance.plannedAt,
    source: provenance.planSource,
    intent: provenance.intentMode,
    role: provenance.plannerRole,
  };
}

/**
 * Mission plans retain their fingerprint only for local binding. Older local
 * report artifacts predate that boundary, so redact every fingerprint-shaped
 * correlator at each Jobs handoff without changing the stored receipt. This
 * remains closed even if a damaged legacy report no longer matches the current
 * planner provenance.
 */
export function automationJobReportSummary(
  job: Pick<AutomationJobRecord, 'plan'>,
  summary: string,
): string {
  if (job.plan.projectMissionScope === undefined) return summary;
  return summary
    .replace(/ · fnv1a64:[0-9a-f]{16}/gu, '')
    .replace(/fnv1a64:[0-9a-f]{16}/gu, '');
}

/** Hides legacy short plan markers from Mission-scoped job names. */
export function automationJobDisplayName(
  job: Pick<AutomationJobRecord, 'plan'>,
): string {
  const name = job.plan.recipeSnapshot.name;
  if (
    job.plan.projectMissionScope === undefined ||
    !job.plan.recipeSnapshot.tags.includes('ai-treatment')
  )
    return name;
  return name.replace(/ · [0-9a-f]{8}$/u, '');
}

export function automationJobOutcomeSummary(
  job: Pick<AutomationJobRecord, 'status' | 'plan' | 'artifacts' | 'batchSummary'>,
): AutomationJobOutcomeSummary | null {
  if (job.status === 'succeeded') return { text: automationJobOutcomeLabel(job), hasMetrics: Boolean(job.batchSummary || job.artifacts.some(artifact => artifact.kind === 'report' && artifact.metrics)) };
  const targetCount = automationJobSelectedTargetCount(job);
  const report = job.artifacts.find(
    (
      artifact,
    ): artifact is Extract<AutomationJobArtifact, { kind: 'report' }> =>
      artifact.kind === 'report',
  );

  if (
    (job.status === 'failed' ||
      job.status === 'cancelled') &&
    report?.metrics
  ) {
    return {
      text: automationJobsBatchOutcomeSummary(automationJobStatusLabel(job.status), report.metrics),
      hasMetrics: true,
    };
  }
  if (targetCount === null) return null;
  const targetLabel = countNoun(targetCount, 'selected photo');
  if (job.status === 'queued')
    return {
      text: `This run is queued for ${targetLabel}.`,
      hasMetrics: false,
    };
  if (job.status === 'running')
    return {
      text: `This run is running for ${targetLabel}.`,
      hasMetrics: false,
    };
  if (job.status === 'paused')
    return {
      text: `This run is paused for ${targetLabel}.`,
      hasMetrics: false,
    };
  if (job.status === 'failed')
    return {
      text: `This run failed with ${targetLabel}.`,
      hasMetrics: false,
    };
  if (job.status === 'cancelled')
    return {
      text: `This run was canceled with ${targetLabel}.`,
      hasMetrics: false,
    };
  return {
    text: `This run was interrupted with ${targetLabel}.`,
    hasMetrics: false,
  };
}

/**
 * Keep changing batch progress in the live region even when the stable row
 * summary is available. Settled explicitly includes skipped targets; the active
 * ordinal is generic target metadata only.
 */
export function automationJobLiveStatus(
  job: Pick<
    AutomationJobRecord,
    'artifacts' | 'batchSummary' | 'plan' | 'status' | 'steps'
  >,
): string {
  if (job.status === 'succeeded') return automationJobOutcomeLabel(job);
  const batchProgress = automationJobBatchProgress(job);
  const progress = batchProgress ?? automationJobProgress(job);
  const unit = batchProgress ? 'photos' : 'steps';
  const progressLabel = batchProgress
    ? automationJobBatchProgressLabel(batchProgress)
    : `${progress.completed} of ${progress.total} ${unit} settled`;
  const currentStep =
    job.steps.find((step) => step.status === 'running') ?? null;

  if (batchProgress) {
    const activeTarget =
      job.status === 'running' &&
      job.batchSummary?.activeOrdinal !== null &&
      job.batchSummary?.activeOrdinal !== undefined
        ? ` Working on photo ${job.batchSummary.activeOrdinal + 1}.`
        : '';
    return `${automationJobStatusLabel(job.status)}. ${progressLabel}.${activeTarget}`;
  }
  const outcomeSummary = automationJobOutcomeSummary(job);
  return (
    outcomeSummary?.text ??
    (currentStep
      ? `${automationJobStatusLabel(job.status)}: ${currentStep.label}. ${progressLabel}.`
      : `${automationJobStatusLabel(job.status)}. ${progressLabel}.`)
  );
}

/** A project in Recently deleted is still in the list but its page cannot open, so it is not available. */
export function automationJobProjectIdentity(
  job: Pick<AutomationJobRecord, 'plan'>,
  projects: readonly Pick<LibraryProject, 'id' | 'name' | 'deletedAt'>[],
): { name: string; id: string; available: boolean } | null {
  const target = job.plan.target;
  if (target.kind !== 'project') return null;
  const current = projects.find((project) => project.id === target.projectId);
  return current
    ? { name: current.name, id: current.id, available: current.deletedAt === undefined }
    : {
        name: target.projectName ?? 'Deleted Project',
        id: target.projectId,
        available: false,
      };
}

export function automationJobExportSource(
  job: Pick<AutomationJobRecord, 'plan'>,
  artifact: Extract<AutomationJobArtifact, { kind: 'file-export' }>,
): string | null {
  if (!artifact.attachmentId) return null;
  const attachment = job.plan.attachments.find(
    (entry) =>
      entry.id === artifact.attachmentId && entry.kind === 'project-document',
  );
  return attachment?.name ?? null;
}

export function canResumeAutomationJob(
  job: Pick<
    AutomationJobRecord,
    'status' | 'plan' | 'attempts' | 'steps' | 'batchSummary'
  >,
): boolean {
  if (
    (job.status !== 'paused' && job.status !== 'interrupted') ||
    job.plan.kind !== 'project-batch-v1'
  )
    return false;
  // V3 batches explicitly certify that no dispatched target is ambiguous.
  return (
    job.batchSummary?.resumeSafety === 'safe' &&
    job.attempts.length < DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob
  );
}

export function automationJobResumeMessage(
  job: Pick<
    AutomationJobRecord,
    'status' | 'plan' | 'attempts' | 'steps' | 'batchSummary'
  >,
): string | null {
  if (
    (job.status === 'queued' ||
      job.status === 'paused' ||
      job.status === 'interrupted') &&
    job.plan.kind === 'project-batch-v1' &&
    job.batchSummary?.resumeSafety === 'safe' &&
    job.attempts.length >= DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob
  )
    return AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY;
  if (job.status !== 'paused' && job.status !== 'interrupted') return null;
  if (canResumeAutomationJob(job))
    return AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY;
  if (job.plan.kind === 'project-batch-v1' && !job.batchSummary)
    return AUTOMATION_JOBS_RESUME_EVIDENCE_UNAVAILABLE_COPY;
  if (job.batchSummary?.resumeSafety === 'uncertain')
    return 'A photo was interrupted after dispatch. Review the project before starting a new run; this run cannot auto-resume.';
  return AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY;
}

/**
 * A cancelled record is not inherently unsafe: a queued job can be cancelled
 * before dispatch and a checkpointed batch can stop at a confirmed boundary.
 * Keep review affordances for actual uncertainty or an attempted failure only.
 */
export function automationJobRequiresReview(
  job: Pick<
    AutomationJobRecord,
    'status' | 'attempts' | 'steps' | 'batchSummary'
  >,
): boolean {
  const uncertain =
    job.steps.some((step) => step.status === 'uncertain') ||
    job.batchSummary?.resumeSafety === 'uncertain';
  if (uncertain) return true;
  if (job.status === 'interrupted')
    return job.batchSummary?.resumeSafety !== 'safe';
  if (job.status === 'failed')
    return (
      job.attempts.length > 0 ||
      job.steps.some((step) => step.status === 'failed')
    );
  if (job.status === 'paused')
    return job.attempts.length > 0 && job.batchSummary?.resumeSafety !== 'safe';
  return false;
}

function recipeStepLabel(
  step: AutomationJobRecord['plan']['recipeSnapshot']['steps'][number],
): string {
  switch (step.type) {
    case 'apply-photo-action':
      return 'photo action';
    case 'apply-look-preset':
      return 'look preset';
    case 'apply-layer-style-preset':
      return 'layer style';
    case 'apply-text-style-preset':
      return 'text style';
    case 'add-text-layer':
      return 'text layer';
    case 'set-foreground-color':
      return 'foreground color';
    case 'set-background-color':
      return 'background color';
    case 'resize-canvas':
      return 'canvas resize';
    case 'isolate-subject': return 'Isolate subject';
    case 'fit-to-window':
      return 'canvas fit';
    case 'export':
      return 'export';
    case 'operator-note':
      return 'operator note';
    // ADR 0030 deliberate change: the mint-only step namespace is part of the
    // closed recipe step union, so this exhaustive label switch names it.
    case 'minted-effect-add':
      return 'reviewed agent-run effect';
    case 'minted-adjustment-add':
      return 'reviewed agent-run adjustment';
    case 'minted-layer-property':
      return 'reviewed agent-run layer property';
  }
}

/** Safe, persisted audit metadata only—never provider reasoning or raw output. */
export function automationJobModelActivity(
  job: Pick<AutomationJobRecord, 'plan'>,
): AutomationJobModelActivity | null {
  const provenance = job.plan.plannerProvenance;
  if (!provenance) return null;
  const types = [
    ...new Set(job.plan.recipeSnapshot.steps.map(recipeStepLabel)),
  ];
  const recipeSummary =
    types.length > 0
      ? `Frozen recipe: ${job.plan.recipeSnapshot.steps.length} reviewed ${job.plan.recipeSnapshot.steps.length === 1 ? 'step' : 'steps'} (${types.join(', ')}).`
      : 'Frozen recipe: no executable recipe steps.';
  const receipt = buildAutomationPlanningReceipt(job);
  const hasObservedReceipt = receipt !== null;
  const role =
    receipt?.planner.plannerRole === 'fast' ? 'Fast Plan' : 'Detailed Plan';
  return {
    planner: hasObservedReceipt
      ? `Planning finished once before this run was queued. Reported planner: ${role} · ${receipt.planner.providerLabel} · ${receipt.planner.modelLabel}.`
      : 'Planner metadata is unverified. No observed local-companion planning receipt is available.',
    activitySummary: receipt
      ? `Route budget: ${receipt.activity.thinkingLevel} thinking · ${receipt.activity.maxRounds} max ${receipt.activity.maxRounds === 1 ? 'round' : 'rounds'} · ${String(receipt.activity.maxOutputTokens)} output tokens per provider round; actual usage unavailable. Observed round ${receipt.activity.observedRound}/${receipt.activity.maxRounds}; final validated stage: plan validated.`
      : null,
    recipeSummary,
    replaySummary:
      'The reviewed recipe replays locally for each photo; this run does not ask the planner again per photo.',
    safetyNotice: hasObservedReceipt
      ? 'Hidden reasoning and raw provider output are not recorded or shown.'
      : 'This record cannot verify an observed local-companion planning pass. Hidden reasoning and raw provider output are not recorded or shown.',
  };
}

/**
 * A deliberately small, local-only handoff. Keep this derived from the same
 * safe display summaries as Model Activity: job identifiers, prompt text,
 * target metadata, provider payloads, and raw output are never copied.
 */
export function automationJobModelActivityHandoffText(
  job: Pick<AutomationJobRecord, 'plan'>,
): string | null {
  const activity = automationJobModelActivity(job);
  if (!activity) return null;
  return [
    `Planner: ${activity.planner}`,
    `Activity: ${activity.activitySummary ?? 'No observed bounded planning activity is available for this record.'}`,
    `Recipe: ${activity.recipeSummary}`,
    `Replay and safety: ${activity.replaySummary} ${activity.safetyNotice} This local brief is descriptive only; it does not approve, queue, rerun, or change the run.`,
  ].join('\n');
}

/**
 * R107 — the sentences a cancel request owns once it can lose its race.
 *
 * A cancel taken on a live batch is a durable write that queues behind the
 * runner's own IndexedDB transactions (measured at 14.1 s on the shipped
 * artifact), so the surface cannot report the outcome at press time. It
 * acknowledges the request instead, and the settled record supplies the truth
 * afterwards. `transition` refuses to settle a job that already carries a
 * cancel, so a request that lands while the job still runs always applies; one
 * that lands after the runner passed its last boundary never can, and says so
 * rather than refusing as an unexplained invalid transition.
 */
export const AUTOMATION_JOB_LATE_CANCEL_COPY = {
  finished:
    'This run finished before the cancel applied. Nothing was canceled.',
  stopped:
    'This run had already stopped before the cancel applied. Nothing was canceled.',
} as const;

/**
 * The durable sentence for a cancel request the runner outran.
 *
 * A terminal job carrying a cancel request is exactly that record: the request
 * was persisted (the existing control shape, so a v5 rollback still decodes the
 * row) after the job had already settled. A cancelled job never reaches here —
 * cancelling clears the control — so this is never a second reading of an
 * applied cancel.
 */
export function automationJobLateCancelNotice(
  job: Pick<AutomationJobRecord, 'control' | 'status'>,
): string | null {
  if (job.control.kind !== 'cancel') return null;
  if (job.status === 'succeeded') return AUTOMATION_JOB_LATE_CANCEL_COPY.finished;
  if (job.status === 'failed') return AUTOMATION_JOB_LATE_CANCEL_COPY.stopped;
  return null;
}

export function automationJobControlError(
  status: 'missing' | 'corrupt' | 'fenced' | 'invalid-transition',
): string {
  if (status === 'missing')
    return 'This run no longer exists. Refresh Activity.';
  if (status === 'corrupt')
    return 'This run cannot be safely changed because its local record is unreadable.';
  if (status === 'fenced')
    return 'Another runner now owns this run. Refresh Activity before trying again.';
  return 'That action is no longer safe for this run. Review its current state.';
}

/**
 * When a run ended, or last changed while it has not. Pinning or acknowledging rewrites `updatedAt`, so reading
 * that here would make an old finished run look like the newest one.
 */
export function automationJobEndedAt(job: Pick<AutomationJobRecord, 'outcome' | 'updatedAt'>): number {
  return job.outcome?.completedAt ?? job.updatedAt;
}

/**
 * The time a row shows, and the word that says what happened then (none for an ended run). `updatedAt` moves on every
 * photo, pin and acknowledgement, so a run that has not ended reads its attempts, the only durable clock.
 */
export function automationJobRowTime(
  job: Pick<AutomationJobRecord, 'status' | 'outcome' | 'updatedAt' | 'createdAt' | 'attempts'>,
): { at: number; word: string | null } {
  switch (job.status) {
    case 'running': return { at: job.attempts[0]?.startedAt ?? job.createdAt, word: ACTIVITY_COPY.rowTime.running };
    case 'queued': return { at: job.createdAt, word: ACTIVITY_COPY.rowTime.queued };
    case 'paused':
    case 'interrupted': return { at: job.attempts.at(-1)?.endedAt ?? job.updatedAt, word: ACTIVITY_COPY.rowTime[job.status] };
    default: return { at: automationJobEndedAt(job), word: null };
  }
}

/** Queue ordering is execution ordering: oldest submitted job is next. */
export function automationJobSections(
  jobs: readonly AutomationJobRecord[],
): AutomationJobSection[] {
  const fifo = (left: AutomationJobRecord, right: AutomationJobRecord) =>
    left.createdAt - right.createdAt || left.id.localeCompare(right.id);
  const newest = (left: AutomationJobRecord, right: AutomationJobRecord) =>
    right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
  const attention = jobs.filter(automationJobNeedsAttention).sort(newest);
  const running = jobs.filter((job) => job.status === 'running').sort(fifo);
  const queued = jobs.filter((job) => job.status === 'queued').sort(fifo);
  // Paused and safely interrupted work remains operational even after its
  // warning acknowledgement; History is terminal-only.
  const saved = jobs
    .filter(
      (job) =>
        (job.status === 'paused' || job.status === 'interrupted') &&
        !automationJobNeedsAttention(job),
    )
    .sort(newest);
  const history = jobs
    .filter(
      (job) =>
        job.status !== 'running' &&
        job.status !== 'queued' &&
        job.status !== 'paused' &&
        job.status !== 'interrupted' &&
        !automationJobNeedsAttention(job),
    )
    .sort((left, right) => automationJobEndedAt(right) - automationJobEndedAt(left) || newest(left, right));
  return [
    { id: 'attention', label: 'Needs You', jobs: attention },
    { id: 'running', label: 'Running', jobs: running },
    { id: 'queued', label: 'Queued', jobs: queued },
    { id: 'saved', label: 'Paused', jobs: saved },
    { id: 'history', label: 'History', jobs: history },
  ];
}

export interface AutomationJobStatCounts {
  readonly processed: number;
  readonly skipped: number;
  readonly needsCheck: number;
  /** Photos the run left to the person that they have since resolved; absent when there are none. */
  readonly resolved?: number;
  readonly exported: number;
}

/**
 * The stat row's numbers, read from the same counts the card's words use, so the two never disagree: a failed or
 * cancelled batch with a report reads the report's metrics (as `automationJobOutcomeSummary` does); otherwise the
 * batch summary, then the report (as `automationJobOutcomeLabel` does), with "needs a check" split out of skipped.
 * `openChecks` is how many of those checks are still open (`useLookRunOpenChecks`); without it all of them are.
 */
export function automationJobStatCounts(
  job: Pick<AutomationJobRecord, 'status' | 'artifacts' | 'batchSummary'>,
  openChecks?: number,
): AutomationJobStatCounts | null {
  if (job.status === 'queued') return null;
  const report = job.artifacts.find((artifact): artifact is Extract<AutomationJobArtifact, { kind: 'report' }> =>
    artifact.kind === 'report' && Boolean(artifact.metrics));
  const metrics = report?.metrics;
  if ((job.status === 'failed' || job.status === 'cancelled') && metrics)
    return { processed: metrics.processed, skipped: metrics.skipped, needsCheck: 0, exported: metrics.exported };
  const counts = job.batchSummary ?? metrics;
  if (!counts) return null;
  const recorded = 'needsCheck' in counts ? counts.needsCheck ?? 0 : 0;
  const needsCheck = Math.min(recorded, openChecks ?? recorded);
  const resolved = recorded - needsCheck;
  return { processed: counts.processed, skipped: counts.skipped - recorded, needsCheck,
    ...(resolved > 0 ? { resolved } : {}), exported: counts.exported };
}
