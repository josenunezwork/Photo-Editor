import type { CohortPreparationPreview } from './cohortPreparationPreview';
import { COHORT_COPY as COPY } from './cohortCopy';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as LOCALIZATION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageMethodLocalizationCopy';

export function CohortPreparationDetails({ preview }: Readonly<{ preview: CohortPreparationPreview }>) {
  return <details><summary className="focus-ring min-h-11 cursor-pointer py-2">{COPY.preparationDetails}</summary>
    <dl className="grid gap-1 break-all text-secondary"><dt>{LOCALIZATION_COPY.model}</dt><dd>{preview.preparation.model.modelId}</dd><dt>{LOCALIZATION_COPY.checkpoint}</dt><dd>{preview.preparation.model.checkpointSha256}</dd><dt>{LOCALIZATION_COPY.revision}</dt><dd>{preview.preparation.model.executionRevision}</dd></dl>
  </details>;
}
