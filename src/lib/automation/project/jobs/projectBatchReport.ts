import {
  CREATIVE_SERIES_JOB_KIND,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
  type AutomationJobArtifact,
  type AutomationJobItem,
  type AutomationJobPlannerProvenance,
  type AutomationJobRecord,
} from './types';
import { PROJECT_METHOD_JOB_KIND } from './projectMethodTypes';

const MAX_REPORT_SUMMARY_LENGTH = 800;
const CANCELLATION_REPORT_NAME = 'Project Batch Cancellation Report';
const MAX_PROJECT_FIELD_LENGTH = 32;
const MAX_RECIPE_FIELD_LENGTH = 40;
const MAX_REASON_LENGTH = 20;
const MAX_COMPLETION_REASON_LENGTH = 64;

function isCheckpointedProjectJobKind(
  kind: AutomationJobRecord['plan']['kind'],
): boolean {
  return (
    kind === 'project-batch-v1'
    || kind === PROJECT_METHOD_JOB_KIND
    || kind === CREATIVE_SERIES_JOB_KIND
    || kind === PROJECT_LOOK_ROLLOUT_JOB_KIND
  );
}

function projectReportOutputNotice(
  kind: AutomationJobRecord['plan']['kind'],
): string {
  if (kind === PROJECT_METHOD_JOB_KIND) return 'Review finished cutouts in the project.';
  return kind === CREATIVE_SERIES_JOB_KIND || kind === PROJECT_LOOK_ROLLOUT_JOB_KIND
    ? 'This record cannot confirm local filesystem persistence.'
    : 'Outputs are not retained; this record cannot confirm local filesystem persistence.';
}

function reportTimestamp(time: number): string {
  return Number.isFinite(time) && Math.abs(time) <= 8.64e15
    ? new Date(time).toISOString()
    : 'time unavailable';
}

function boundedReportField(
  value: string,
  maxLength: number,
  fallback: string,
): string {
  const normalized = value
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return fallback;
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1)}…`;
}

function plannerReportLine(
  provenance: AutomationJobPlannerProvenance | undefined,
  omitFingerprint = false,
): string {
  if (!provenance) return '';
  const route = `Reported planner (unverified): ${boundedReportField(provenance.providerLabel, 24, 'Unknown provider')} · ${boundedReportField(provenance.modelLabel, 32, 'Unknown model')} · ${provenance.plannerRole} · ${provenance.intentMode}`;
  return omitFingerprint ? route : `${route} · ${provenance.planFingerprint}`;
}

function reportIdentity(input: {
  projectName: string;
  projectId: string;
  recipeName: string;
}): string[] {
  return [
    `Project: ${boundedReportField(input.projectName, MAX_PROJECT_FIELD_LENGTH, 'Unnamed Project')} (${boundedReportField(input.projectId, MAX_PROJECT_FIELD_LENGTH, 'unknown-project')})`,
    `Recipe: ${boundedReportField(input.recipeName, MAX_RECIPE_FIELD_LENGTH, 'Unnamed Recipe')}`,
  ];
}

/** Mandatory sections are bounded before assembly, so no durable fact is cut off. */
function assembleReport(mandatory: readonly string[]): string {
  const required = mandatory.filter(Boolean).join('\n');
  if (required.length > MAX_REPORT_SUMMARY_LENGTH) {
    throw new Error(
      'The mandatory project batch report exceeds its bounded summary limit.',
    );
  }
  return required;
}

function boundedReasons(
  label: string,
  reasons: readonly string[],
  maxReasonLength = MAX_REASON_LENGTH,
): string {
  const bounded = reasons
    .slice(0, 3)
    .map((reason) =>
      boundedReportField(reason, maxReasonLength, 'Reason unavailable'),
    );
  return bounded.length === 0
    ? ''
    : `${label}: ${bounded.join(' | ')}${reasons.length > bounded.length ? ' | Additional reasons omitted.' : ''}`;
}

export function projectBatchReportSummary(input: {
  projectName: string;
  projectId: string;
  recipeName: string;
  processed: number;
  skipped: number;
  exports: number;
  skippedReasons: readonly string[];
  completedAt: number;
  plannerProvenance?: AutomationJobPlannerProvenance;
  omitPlannerFingerprint?: boolean;
}): string {
  return renderCompletedReportSummary(input, 'project-batch-v1');
}

export function checkpointedProjectReportSummary(
  input: Parameters<typeof projectBatchReportSummary>[0],
  kind: AutomationJobRecord['plan']['kind'],
): string {
  return renderCompletedReportSummary(input, kind);
}

function renderCompletedReportSummary(
  input: Parameters<typeof projectBatchReportSummary>[0],
  kind: AutomationJobRecord['plan']['kind'],
): string {
  return assembleReport([
    ...reportIdentity(input),
    `Processed: ${input.processed}; skipped: ${input.skipped}; browser download requests initiated: ${input.exports}.`,
    `Completed: ${reportTimestamp(input.completedAt)}`,
    plannerReportLine(input.plannerProvenance, input.omitPlannerFingerprint),
    projectReportOutputNotice(kind),
    boundedReasons(
      'Skipped reasons',
      input.skippedReasons,
      MAX_COMPLETION_REASON_LENGTH,
    ),
  ]);
}

/**
 * A terminal failure may follow streamed browser downloads. This bounded receipt
 * records only what the coordinator observed before the failure; it deliberately
 * does not infer filesystem persistence or a retry-safe completion state.
 */
export function projectBatchPartialReportSummary(input: {
  projectName: string;
  projectId: string;
  recipeName: string;
  processed: number;
  exports: number;
  error: string;
  completedAt: number;
  plannerProvenance?: AutomationJobPlannerProvenance;
  omitPlannerFingerprint?: boolean;
}): string {
  return assembleReport([
    ...reportIdentity(input),
    `Partial outcome: ${input.processed} completed target${input.processed === 1 ? '' : 's'}; skipped: unknown; browser download requests initiated: ${input.exports}.`,
    `Failed: ${boundedReportField(input.error, 160, 'Failure reason unavailable')}`,
    `Completed: ${reportTimestamp(input.completedAt)}`,
    plannerReportLine(input.plannerProvenance, input.omitPlannerFingerprint),
    'Outputs are not retained; this record cannot confirm local filesystem persistence. Review this uncertain attempt before retrying.',
  ]);
}

/** A cancellation receipt records only durable target boundaries, never inferred outputs. */
export function projectBatchCancellationReportSummary(input: {
  projectName: string;
  projectId: string;
  recipeName: string;
  processed: number;
  skipped: number;
  exports: number;
  remaining: number;
  uncertain: number;
  skippedReasons: readonly string[];
  uncertainReasons: readonly string[];
  cancelledAt: number;
  plannerProvenance?: AutomationJobPlannerProvenance;
  omitPlannerFingerprint?: boolean;
}): string {
  return renderCancellationReportSummary(input, 'project-batch-v1');
}

function renderCancellationReportSummary(
  input: Parameters<typeof projectBatchCancellationReportSummary>[0],
  kind: AutomationJobRecord['plan']['kind'],
): string {
  return assembleReport([
    ...reportIdentity(input),
    `Cancelled outcome: ${input.processed} processed; ${input.skipped} skipped; ${input.remaining} remaining; ${input.uncertain} uncertain; browser download requests initiated: ${input.exports}.`,
    `Cancelled: ${reportTimestamp(input.cancelledAt)}`,
    plannerReportLine(input.plannerProvenance, input.omitPlannerFingerprint),
    projectReportOutputNotice(kind),
    boundedReasons('Skipped reasons', input.skippedReasons),
    boundedReasons('Uncertain reasons', input.uncertainReasons),
  ]);
}

export function buildProjectBatchUnavailableCancellationReport(
  record: AutomationJobRecord,
  cancelledAt: number,
  unavailableBecause: 'legacy-checkpoint-missing' | 'checkpoint-ledger-corrupt',
  projectName?: string,
): AutomationJobArtifact | null {
  if (
    !isCheckpointedProjectJobKind(record.plan.kind) ||
    record.plan.target.kind !== 'project'
  )
    return null;
  const corrupt = unavailableBecause === 'checkpoint-ledger-corrupt';
  const cause = corrupt
    ? 'because the checkpoint ledger is corrupt'
    : 'for this legacy record';
  return {
    kind: 'report',
    id: `report:${record.id}`,
    name: CANCELLATION_REPORT_NAME,
    summary: assembleReport([
      ...reportIdentity({
        projectName:
          projectName ?? record.plan.target.projectName ?? 'Deleted Project',
        projectId: record.plan.target.projectId,
        recipeName: record.plan.recipeSnapshot.name,
      }),
      `Cancelled outcome: processed, skipped, remaining, uncertain, and browser download request counts are unavailable ${cause}.`,
      `Cancelled: ${reportTimestamp(cancelledAt)}`,
      plannerReportLine(
        record.plan.plannerProvenance,
        record.plan.projectMissionScope !== undefined,
      ),
      projectReportOutputNotice(record.plan.kind),
      `Skipped and uncertain reasons are unavailable ${cause}.`,
    ]),
    createdAt: cancelledAt,
  };
}

/**
 * Builds the canonical cancellation artifact from the V3 item ledger. The
 * summary fields are checked against that ledger so callers cannot publish a
 * plausible-looking receipt from stale coarse counters.
 */
export function buildProjectBatchCancellationReport(
  record: AutomationJobRecord,
  items: readonly AutomationJobItem[],
  cancelledAt: number,
  projectName?: string,
): AutomationJobArtifact | null {
  if (!isCheckpointedProjectJobKind(record.plan.kind)) return null;
  if (record.plan.target.kind !== 'project') {
    throw new Error('The project batch cancellation ledger is unavailable.');
  }
  if (
    !Number.isSafeInteger(cancelledAt) ||
    cancelledAt < 0 ||
    cancelledAt > 8.64e15
  ) {
    throw new Error('The project batch cancellation time is invalid.');
  }
  const attachments = record.plan.attachments.filter(
    (entry): entry is Extract<typeof entry, { kind: 'project-document' }> =>
      entry.kind === 'project-document',
  );
  const summary = record.batchSummary;
  if (!summary) {
    return buildProjectBatchUnavailableCancellationReport(
      record,
      cancelledAt,
      'legacy-checkpoint-missing',
      projectName,
    );
  }
  if (attachments.length !== summary.total || items.length !== summary.total) {
    throw new Error(
      'The project batch cancellation ledger target count does not match the approved plan.',
    );
  }

  let processed = 0;
  let skipped = 0;
  let exports = 0;
  let remaining = 0;
  let uncertain = 0;
  const skippedReasons: string[] = [];
  const uncertainReasons: string[] = [];
  for (let ordinal = 0; ordinal < summary.total; ordinal += 1) {
    const attachment = attachments[ordinal];
    const item = items[ordinal];
    if (
      !attachment ||
      !item ||
      item.jobId !== record.id ||
      item.ordinal !== ordinal ||
      item.attachmentId !== attachment.id ||
      item.documentRefId !== attachment.documentRefId
    ) {
      throw new Error(
        'The project batch cancellation ledger does not match the approved target order.',
      );
    }
    exports += item.exportCount;
    if (item.status === 'succeeded') processed += 1;
    else if (item.status === 'skipped') {
      skipped += 1;
      if (item.skipReason !== null) skippedReasons.push(item.skipReason);
    } else if (item.status === 'pending') remaining += 1;
    else if (item.status === 'uncertain') {
      uncertain += 1;
      if (item.skipReason !== null) uncertainReasons.push(item.skipReason);
    } else {
      throw new Error(
        'The project batch cancellation ledger still has an active target.',
      );
    }
  }

  const completed = processed + skipped;
  if (
    summary.activeOrdinal !== null ||
    summary.activeTimeMs !== null ||
    summary.completed !== completed ||
    summary.nextOrdinal !== completed ||
    summary.processed !== processed ||
    summary.skipped !== skipped ||
    summary.exported !== exports ||
    (summary.resumeSafety === 'safe' && uncertain !== 0) ||
    (summary.resumeSafety === 'uncertain' && uncertain !== 1)
  ) {
    throw new Error(
      'The project batch cancellation totals do not match the durable target ledger.',
    );
  }
  for (let ordinal = 0; ordinal < summary.total; ordinal += 1) {
    const status = items[ordinal]!.status;
    if (ordinal < completed && status !== 'succeeded' && status !== 'skipped') {
      throw new Error(
        'The project batch cancellation ledger terminal prefix is not contiguous.',
      );
    }
    if (ordinal === completed && status === 'uncertain') continue;
    if (ordinal >= completed && status !== 'pending') {
      throw new Error(
        'The project batch cancellation ledger terminal prefix is not contiguous.',
      );
    }
  }

  return {
    kind: 'report',
    id: `report:${record.id}`,
    name: CANCELLATION_REPORT_NAME,
    summary: renderCancellationReportSummary({
      projectName:
        projectName ?? record.plan.target.projectName ?? 'Deleted Project',
      projectId: record.plan.target.projectId,
      recipeName: record.plan.recipeSnapshot.name,
      processed,
      skipped,
      exports,
      remaining,
      uncertain,
      skippedReasons,
      uncertainReasons,
      cancelledAt,
      ...(record.plan.plannerProvenance
        ? { plannerProvenance: record.plan.plannerProvenance }
        : {}),
      ...(record.plan.projectMissionScope !== undefined
        ? { omitPlannerFingerprint: true }
        : {}),
    }, record.plan.kind),
    metrics: { processed, skipped, exported: exports },
    createdAt: cancelledAt,
  };
}

/**
 * Keeps the terminal report even at the artifact retention limit. A canonical
 * report is replaced in place; otherwise the newest retained artifact yields
 * its slot to the report.
 */
export function upsertProjectBatchCancellationReport(
  artifacts: readonly AutomationJobArtifact[],
  report: AutomationJobArtifact,
  maxArtifacts: number,
): AutomationJobArtifact[] {
  if (
    report.kind !== 'report' ||
    report.name !== CANCELLATION_REPORT_NAME ||
    maxArtifacts < 1
  ) {
    throw new Error(
      'The project batch cancellation report cannot be retained.',
    );
  }
  const existingIndex = artifacts.findIndex(
    (artifact) => artifact.id === report.id,
  );
  if (existingIndex >= 0) {
    const existing = artifacts[existingIndex]!;
    if (JSON.stringify(existing) === JSON.stringify(report))
      return artifacts.slice();
    const next = artifacts.slice();
    next[existingIndex] = report;
    return next;
  }
  if (artifacts.length < maxArtifacts) return [...artifacts, report];
  return [...artifacts.slice(0, maxArtifacts - 1), report];
}
