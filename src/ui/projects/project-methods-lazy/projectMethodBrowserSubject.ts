import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';

/** Scoped Jobs supply only subject inference that runs inside the browser. */
export const browserProjectMethodSubjectEvidence: NonNullable<ProjectMethodExecutionPorts['browserSubjectEvidence']> = async (definition, source, signal) => {
  if (definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(definition.artifact) || source.evidence) return source.evidence;
  const { evidence } = await resolveMethodSubject(definition.artifact, source, {
    signal,
    getObjectModel: async () => (await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')).browserLocalObjectModel(signal),
  });
  return evidence;
};
