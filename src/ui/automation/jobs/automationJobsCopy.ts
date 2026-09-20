import { countNoun } from '@/lib/shell/copyFormat';

export const AUTOMATION_JOBS_ARTIFACT_COPY = Object.freeze({
  next: 'Next Artifacts',
  previous: 'Previous Artifacts',
  retainedMetadata:
    'Retained artifact metadata only; output file bytes are not retained here.',
});

export function automationJobsArtifactPageSummary(
  displayedArtifactCount: number,
  page: number,
  pageCount: number,
): string {
  return `Showing ${countNoun(displayedArtifactCount, 'entry', 'entries')} on page ${page.toLocaleString()} of ${pageCount.toLocaleString()}.`;
}

export function automationJobsBatchOutcomeSummary(
  statusLabel: string,
  metrics: { processed: number; skipped: number; exported: number },
): string {
  const { processed, skipped, exported } = metrics;
  return `${statusLabel}: ${countNoun(processed + skipped, 'target')} settled: ${countNoun(processed, 'target')} processed · ${countNoun(skipped, 'target')} skipped · ${countNoun(exported, 'browser download request')} initiated.`;
}
