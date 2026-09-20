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
  return `Showing ${countNoun(displayedArtifactCount, 'entry')} on page ${page.toLocaleString()} of ${pageCount.toLocaleString()}.`;
}
