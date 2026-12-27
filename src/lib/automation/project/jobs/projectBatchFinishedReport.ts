/** The reports of a run that ended by itself. Only the job runner writes them, so they load with it and not at start-up. */
import {
  assembleReport,
  boundedReasons,
  boundedReportField,
  plannerReportLine,
  projectReportOutputNotice,
  reportIdentity,
  reportTimestamp,
} from './projectBatchReport';
import type { AutomationJobPlannerProvenance, AutomationJobRecord } from './types';

const MAX_COMPLETION_REASON_LENGTH = 64;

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
